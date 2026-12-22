"""Select transaction and budget facts explicitly requested in an AI question."""
from __future__ import annotations

import re
from calendar import monthrange
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.cash_flow import is_card_payment
from app.domain.entities import Transaction
from app.domain.merchant_rules import normalize_merchant_rule
from app.domain.category_mapping import ALIASES, normalized as normalize_category
from app.core.financial_date import financial_today
from app.persistence.repositories.budget_repository import BudgetRepository
from app.persistence.repositories.transaction_repository import TransactionRepository
from app.services.activity_history import shift_month

_MONTHS = {
    name: number for number, name in enumerate(
        ("january", "february", "march", "april", "may", "june",
         "july", "august", "september", "october", "november", "december"),
        1,
    )
}
_DETAIL_WORDS = re.compile(r"\b(transaction|transactions|purchase|purchases|charge|charges|deposit|deposits|show|list|which)\b")
_BROAD_DETAIL_REQUEST = re.compile(
    r"(?:\b(?:my|show|list|recent|latest|all)\b.{0,30}\b(?:transactions?|purchases?|charges?|deposits?)\b)"
    r"|(?:\b(?:transactions?|purchases?|charges?|deposits?)\b.{0,20}\b(?:recent|latest|last|this)\b)"
)
_BUDGET_WORDS = re.compile(
    r"\b(budget|category|categories|spent|spend|spending|expenditure|expenditures)\b"
)
_COMPARISON_WORDS = re.compile(
    r"\b(compare|comparison|histor(?:y|ical)|trend|average|previous months?|prior months?|"
    r"past months?|other months?|month over month)\b"
)
_GENERIC_MERCHANT_WORDS = {
    "payment", "purchase", "online", "transfer", "transaction", "debit", "credit",
    "card", "store", "market", "shop", "pending", "deposit", "withdrawal",
    "from", "with", "into", "the", "and", "for", "your", "inc", "llc", "corp",
    "company",
}


@dataclass
class _CategoryTotals:
    spent: Decimal = Decimal("0")
    pending: Decimal = Decimal("0")
    transactions: int = 0


def _money(value: Decimal) -> str:
    return str(value.quantize(Decimal("0.01")))


def _month_end(value: date) -> date:
    return value.replace(day=monthrange(value.year, value.month)[1])


def _requested_period(message: str, reference: date) -> tuple[date, date, str] | None:
    lowered = message.lower()
    current = reference.replace(day=1)
    if re.search(r"\byesterday\b", lowered):
        day = reference - timedelta(days=1)
        return day, day, day.isoformat()
    if re.search(r"\btoday\b", lowered):
        return reference, reference, reference.isoformat()
    interval = re.search(r"\b(20\d\d-\d\d-\d\d)\s*(?:through|to|until|[-\u2013])\s*(20\d\d-\d\d-\d\d)\b", lowered)
    if interval:
        try:
            start, end = sorted(date.fromisoformat(value) for value in interval.groups())
        except ValueError:
            return None
        return start, end, f"{start} through {end}"
    exact_day = re.search(r"\b(20\d{2})-(0[1-9]|1[0-2])-([0-3]\d)\b", lowered)
    if exact_day:
        try:
            day = date.fromisoformat(exact_day.group(0))
            return day, day, day.isoformat()
        except ValueError:
            pass
    if "last month" in lowered:
        start = shift_month(current, -1)
        return start, _month_end(start), "last month"
    if "this month" in lowered or "month to date" in lowered or "mtd" in lowered:
        return current, reference, "this month to date"
    if "last year" in lowered:
        return date(reference.year - 1, 1, 1), date(reference.year - 1, 12, 31), "last year"
    if "this year" in lowered or "year to date" in lowered or "ytd" in lowered:
        return date(reference.year, 1, 1), reference, "this year to date"

    match = re.search(r"\blast\s+(\d{1,2})\s+months?\b", lowered)
    if match:
        count = min(24, max(1, int(match.group(1))))
        start = shift_month(current, -(count - 1))
        return start, reference, f"last {count} months"

    match = re.search(r"\b(20\d{2})-(0[1-9]|1[0-2])\b", lowered)
    if match:
        start = date(int(match.group(1)), int(match.group(2)), 1)
        return start, _month_end(start), match.group(0)

    for name, number in _MONTHS.items():
        if not re.search(rf"\b{name}\b", lowered):
            continue
        year_match = re.search(rf"\b{name}\s+(20\d{{2}})\b", lowered)
        year = int(year_match.group(1)) if year_match else reference.year
        if not year_match and number > reference.month:
            year -= 1
        start = date(year, number, 1)
        return start, _month_end(start), f"{name.title()} {year}"
    return None


def _mentioned_amounts(message: str) -> set[Decimal]:
    values: set[Decimal] = set()
    amount_pattern = re.compile(
        r"(?:\$\s*\d{1,7}(?:,\d{3})*(?:\.\d{1,2})?)"
        r"|(?:\b\d{1,7}(?:,\d{3})*\.\d{1,2}\b)"
        r"|(?:\b\d{1,7}(?:,\d{3})*(?:\.\d{1,2})?\s+(?:dollars?|bucks?)\b)",
        re.IGNORECASE,
    )
    for matched in amount_pattern.findall(message):
        raw = re.sub(r"(?:dollars?|bucks?)", "", matched, flags=re.IGNORECASE).strip()
        try:
            values.add(abs(Decimal(raw.replace("$", "").replace(",", ""))).quantize(Decimal("0.01")))
        except InvalidOperation:
            continue
    return values


def _merchant_is_mentioned(merchant: str, message: str) -> bool:
    # Do not run the whole question through merchant-rule normalization: that
    # intentionally strips text following words such as "transaction number",
    # which would also erase a merchant named later in a natural question.
    question = " ".join(re.findall(r"[a-z0-9]+", message.lower().replace("_", " ")))
    candidate = normalize_merchant_rule(merchant, collapse_transfers=False)
    if not candidate or not question:
        return False
    if candidate in question:
        return True
    question_words = set(re.findall(r"[a-z0-9]+", question))
    distinctive = {
        word for word in re.findall(r"[a-z0-9]+", candidate)
        if len(word) >= 4 and not word.isdigit() and word not in _GENERIC_MERCHANT_WORDS
    }
    return bool(distinctive) and distinctive.issubset(question_words)


def _category_is_mentioned(name: str, normalized_question: str) -> bool:
    category_name = normalize_category(name)
    if re.search(rf"\b{re.escape(category_name)}\b", normalized_question):
        return True
    for aliases in ALIASES:
        if category_name not in aliases:
            continue
        return any(
            re.search(rf"\b{re.escape(alias)}\b", normalized_question)
            for alias in aliases
        )
    return False


def _payment_leg(row: Transaction) -> bool:
    return bool(getattr(row, "is_duplicate_bilt_housing_charge", False)) or is_card_payment(
        row.type.value, row.category, row.merchant
    )


async def build_relevant_activity_context(
    session: AsyncSession,
    user_id: UUID,
    message: str,
    reference: date | None = None,
    completed_history_months: list[date] | None = None,
) -> dict | None:
    """Return only ledger facts selected by the user's current question."""
    today = reference or financial_today()
    lowered = " ".join(message.lower().split())
    current_message = message.split("\nPrior user request:", 1)[0]
    current_lowered = " ".join(current_message.lower().split())
    comparison_request = bool(_COMPARISON_WORDS.search(current_lowered))
    explicit_period = _requested_period(current_lowered, today)
    if not explicit_period and not comparison_request:
        explicit_period = _requested_period(lowered, today)
    categories = [row for row in await BudgetRepository(session).list_categories(user_id) if row.active]
    normalized_question = " ".join(re.findall(r"[a-z0-9]+", lowered.replace("&", " and ")))
    normalized_current = " ".join(
        re.findall(r"[a-z0-9]+", current_lowered.replace("&", " and "))
    )
    current_categories = [
        row for row in categories
        if _category_is_mentioned(row.name, normalized_current)
    ]
    matched_categories = current_categories or [
        row for row in categories
        if _category_is_mentioned(row.name, normalized_question)
    ]
    asks_about_spending = bool(re.search(r"\b(spent|spend|spending|expenses?|expenditures?)\b", lowered))
    broad_budget_request = (
        bool(_BUDGET_WORDS.search(lowered))
        and ("budget" in lowered or "category" in lowered or "categories" in lowered)
    ) or asks_about_spending
    mentions_detail = bool(_DETAIL_WORDS.search(lowered))
    amounts = (_mentioned_amounts(current_message) or _mentioned_amounts(message)) if mentions_detail else set()

    # Merchant matching stays local. Never present a partial page as a complete total.
    trailing_start = shift_month(today.replace(day=1), -11)
    lookup_start, lookup_end = (
        (trailing_start, today)
        if not explicit_period else (explicit_period[0], explicit_period[1])
    )
    repository = TransactionRepository(session)
    ledger, ledger_total = await repository.list_for_user(
        user_id, since=lookup_start, until=lookup_end, limit=2000
    )
    if ledger_total > len(ledger):
        # Re-read in one ordered query so a sync cannot shift offsets between pages.
        ledger, ledger_total = await repository.list_for_user(
            user_id, since=lookup_start, until=lookup_end, limit=ledger_total
        )
        if len(ledger) != ledger_total:
            return {"ledger_sample_incomplete": True}
    current_merchants = sorted({
        row.merchant for row in ledger if _merchant_is_mentioned(row.merchant, current_message)
    })
    matched_merchants = current_merchants
    if not matched_merchants and not current_categories:
        matched_merchants = sorted({
            row.merchant for row in ledger if _merchant_is_mentioned(row.merchant, message)
        })
    broad_detail_request = bool(_BROAD_DETAIL_REQUEST.search(lowered))
    detail_request = bool(
        matched_merchants or amounts or broad_detail_request
        or (matched_categories and mentions_detail)
    )

    cash_flow_request = "cash flow" in current_lowered or "cashflow" in current_lowered
    relevant = bool(cash_flow_request or matched_categories or matched_merchants or amounts or detail_request or broad_budget_request)
    if not relevant:
        return None

    if comparison_request and not explicit_period:
        start, end, label = lookup_start, lookup_end, "trailing 12 months"
    elif explicit_period:
        start, end, label = explicit_period
    elif matched_merchants or (detail_request and not matched_categories):
        start, end, label = lookup_start, lookup_end, "trailing 12 months"
    else:
        start, end, label = today.replace(day=1), today, "this month to date"
    rows = [row for row in ledger if start <= row.posted_at <= end]

    selected_categories = matched_categories or (categories if broad_budget_request else [])
    category_ids = {row.id for row in selected_categories}
    category_totals: dict[UUID, _CategoryTotals] = defaultdict(_CategoryTotals)
    for row in rows:
        if row.budget_category_id not in category_ids or row.ignored_from_budget or _payment_leg(row):
            continue
        if row.type.value not in {"expense", "transfer"}:
            continue
        spent = -row.amount
        totals = category_totals[row.budget_category_id]
        totals.spent += spent
        totals.transactions += 1
        if row.status.value == "pending":
            totals.pending += spent

    payload: dict = {
        "selection": "Only activity explicitly relevant to the user's question is included.",
        "period": {"label": label, "start": start.isoformat(), "end": end.isoformat()},
    }
    if cash_flow_request:
        active = {category.id for category in categories}
        income = sum((row.amount for row in rows if row.type.value == "income" and not _payment_leg(row)), Decimal("0"))
        assigned = sum((-row.amount for row in rows if row.type.value in {"expense", "transfer"}
                        and row.budget_category_id in active and not row.ignored_from_budget
                        and not _payment_leg(row)), Decimal("0"))
        payload["chart_cash_flow"] = {
            "income": _money(income), "assigned_spending": _money(assigned), "net": _money(income - assigned),
        }
    if selected_categories:
        payload["budget_totals"] = {
            "scope": "matched categories" if matched_categories else "all active categories",
            "monthly_budget": _money(sum((category.monthly_limit for category in selected_categories), Decimal("0"))),
            "net_spending_in_period": _money(sum((totals.spent for totals in category_totals.values()), Decimal("0"))),
            "pending_in_period": _money(sum((totals.pending for totals in category_totals.values()), Decimal("0"))),
            "transaction_count": sum(totals.transactions for totals in category_totals.values()),
        }
        if comparison_request:
            monthly_totals: dict[date, _CategoryTotals] = defaultdict(_CategoryTotals)
            for row in rows:
                if row.budget_category_id not in category_ids or row.ignored_from_budget or _payment_leg(row):
                    continue
                if row.type.value not in {"expense", "transfer"}:
                    continue
                month = row.posted_at.replace(day=1)
                totals = monthly_totals[month]
                totals.spent += -row.amount
                totals.transactions += 1
            if completed_history_months is not None:
                completed_months = [
                    month for month in completed_history_months
                    if start <= month <= end
                ]
                months = [*completed_months]
                current_month = today.replace(day=1)
                if start <= current_month <= end and current_month not in months:
                    months.append(current_month)
            else:
                months = []
                month = start.replace(day=1)
                while month <= end.replace(day=1):
                    months.append(month)
                    month = shift_month(month, 1)
                completed_months = [month for month in months if month != today.replace(day=1)]
            payload["budget_monthly_history"] = {
                "average_monthly_spending_completed_months": _money(
                    sum((monthly_totals[month].spent for month in completed_months), Decimal("0"))
                    / len(completed_months)
                ) if completed_months else None,
                "completed_month_count": len(completed_months),
                "months": [
                    {
                        "month": month.isoformat()[:7],
                        "net_spending": _money(monthly_totals[month].spent),
                        "transaction_count": monthly_totals[month].transactions,
                        "month_to_date": month == today.replace(day=1),
                    }
                    for month in months
                ],
            }

    if detail_request:
        active_ids = {category.id for category in categories}
        matches = rows
        if matched_merchants:
            matches = [row for row in matches if row.merchant in matched_merchants]
        if amounts:
            matches = [row for row in matches if abs(row.amount).quantize(Decimal("0.01")) in amounts]
        if matched_categories:
            matches = [row for row in matches if row.budget_category_id in category_ids]
        payload["matching_activity"] = {
            "transaction_count": len(matches),
            "net_amount": _money(sum((row.amount for row in matches), Decimal("0"))),
            "budget_counted_expense": _money(sum(
                (-row.amount for row in matches if row.type.value in {"expense", "transfer"} and
                 row.budget_category_id in active_ids and not row.ignored_from_budget and
                 not _payment_leg(row)),
                Decimal("0"),
            )),
        }
    payload["ledger_sample_incomplete"] = False
    return payload
