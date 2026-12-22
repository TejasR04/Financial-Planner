"""Fixed-size allowlist shared by external reporting transports, including legacy captures."""
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any


def _amount(value: Any) -> Decimal | None:
    try:
        amount = Decimal(str(value))
        if amount.is_finite() and abs(amount) < 10**18:
            return amount.quantize(Decimal("0.01"))
    except InvalidOperation:
        pass
    return None


def _money(value: Any) -> str | None:
    amount = _amount(value)
    return format(amount, "f") if amount is not None else None


def _date(value: Any, *, timestamp: bool = False) -> str | None:
    try:
        if timestamp:
            return datetime.fromisoformat(value).isoformat(timespec="seconds")
        return date.fromisoformat(value).isoformat()
    except (TypeError, ValueError):
        return None


def _budget(data: dict[str, Any]) -> dict[str, Any] | None:
    if not isinstance(data.get("categories"), list):
        return None
    limit = spent = pending = Decimal(0)
    for row in data["categories"]:
        if not isinstance(row, dict) or row.get("active") is not True:
            continue
        cap, posted, held = (_amount(row.get(key)) for key in ("monthly_limit", "spent", "pending"))
        if cap is None or posted is None or held is None:
            return None
        limit += cap
        spent += posted
        pending += held
    other = data.get("uncategorized") or {}
    unassigned, held = _amount(other.get("spent")), _amount(other.get("pending"))
    used = spent + pending
    extra = None if unassigned is None or held is None else unassigned + held
    return {
        "month": _date(data.get("month")), "budgeted": _money(limit),
        "categorized_spending": _money(used), "pending_included": _money(pending + held) if held is not None else None,
        "remaining": _money(limit - used - extra) if extra is not None else None, "unassigned_spending": _money(extra),
        "total_spending": _money(used + extra) if extra is not None else None,
    }


def agent_summary(data: dict[str, Any]) -> dict[str, Any]:
    """Never forward user text, provider payloads, IDs, raw errors or audit events."""
    status = data.get("status", "ready")
    result: dict[str, Any] = {
        "status": status if status in ("ready", "pending", "failed") else "unavailable",
        "date": _date(data.get("date")), "captured_at": _date(data.get("captured_at"), timestamp=True),
    }
    if status != "ready":
        return result
    summary = data.get("summary") or {}
    investments = data.get("investments") or {}
    changes = data.get("changes") or {}
    currency = summary.get("currency")
    result.update({
        "currency": currency if isinstance(currency, str) and len(currency) == 3
        and currency.isascii() and currency.isalpha() and currency.isupper() else None,
        "summary": {key: _money(summary.get(key)) for key in ("net_worth", "assets", "liabilities")},
        "investments": {"account_value": _money(investments.get("account_value"))},
        "budgets": _budget(data.get("budgets") or {}),
        "freshness_warning": bool((data.get("freshness") or {}).get("warnings")),
    })
    ledger = data.get("cash_flow")
    if isinstance(ledger, dict):
        result["cash_flow"] = {
            "since": _date(ledger.get("since")), "through": _date(ledger.get("through")),
            **{key: _money(ledger.get(key)) for key in ("income", "spending", "net_cash_flow")},
            "includes_pending": True,
        }
    if changes.get("baseline") is False:
        result["change_since_previous_capture"] = {
            "net_worth": _money(((changes.get("summary_totals") or {}).get("net_worth") or {}).get("change")),
            "investment_balance": _money(((changes.get("investment_totals") or {}).get("account_value") or {}).get("change")),
        }
    return result
