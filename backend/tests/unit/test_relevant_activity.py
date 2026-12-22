from datetime import date
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest

from app.ai import relevant_activity
from app.domain.entities import Transaction
from app.domain.enums import TransactionStatus, TransactionType


def transaction(
    merchant: str,
    amount: str,
    posted_at: date,
    *,
    category_id=None,
    category_name=None,
) -> Transaction:
    return Transaction(
        id=uuid4(), account_id=uuid4(), posted_at=posted_at, merchant=merchant,
        category="FOOD_AND_DRINK", amount=Decimal(amount), type=TransactionType.EXPENSE,
        status=TransactionStatus.CLEARED, budget_category_id=category_id,
        budget_category_name=category_name, account_name="Checking",
    )


@pytest.fixture
def activity_repositories(monkeypatch: pytest.MonkeyPatch):
    dining_id = uuid4()
    groceries_id = uuid4()
    categories = [
        SimpleNamespace(id=dining_id, name="Drinks & Dining", group_name="Lifestyle", monthly_limit=Decimal("500"), active=True),
        SimpleNamespace(id=groceries_id, name="Groceries", group_name="Living", monthly_limit=Decimal("600"), active=True),
    ]
    rows = [
        transaction("Starbucks Store 123", "-12.50", date(2026, 9, 8), category_id=dining_id, category_name="Drinks & Dining"),
        transaction("Neighborhood Cafe", "-35.00", date(2026, 9, 4), category_id=dining_id, category_name="Drinks & Dining"),
        transaction("Fresh Market", "-80.00", date(2026, 8, 12), category_id=groceries_id, category_name="Groceries"),
    ]
    budget_repo = SimpleNamespace(list_categories=AsyncMock(return_value=categories))
    transaction_repo = SimpleNamespace(list_for_user=AsyncMock(return_value=(rows, len(rows))))
    monkeypatch.setattr(relevant_activity, "BudgetRepository", lambda session: budget_repo)
    monkeypatch.setattr(relevant_activity, "TransactionRepository", lambda session: transaction_repo)
    return dining_id, groceries_id


@pytest.mark.asyncio
async def test_unrelated_question_does_not_send_ledger_data(activity_repositories) -> None:
    result = await relevant_activity.build_relevant_activity_context(
        object(), uuid4(), "Can I retire at 60?", date(2026, 9, 20)
    )
    assert result is None


@pytest.mark.asyncio
async def test_named_budget_category_sends_current_period_total_without_transactions(activity_repositories) -> None:
    result = await relevant_activity.build_relevant_activity_context(
        object(), uuid4(), "How much have I spent on Dining?", date(2026, 9, 20)
    )
    assert result["period"]["label"] == "this month to date"
    assert result["budget_totals"] == {
        "scope": "matched categories", "monthly_budget": "500.00",
        "net_spending_in_period": "47.50", "pending_in_period": "0.00", "transaction_count": 2,
    }
    assert "transactions" not in result


@pytest.mark.asyncio
async def test_named_merchant_sends_only_matching_totals(activity_repositories) -> None:
    result = await relevant_activity.build_relevant_activity_context(
        object(), uuid4(), "Show my Starbucks transactions", date(2026, 9, 20)
    )
    assert result["period"]["label"] == "trailing 12 months"
    assert result["matching_activity"]["transaction_count"] == 1
    assert result["matching_activity"]["net_amount"] == "-12.50"
    assert "Starbucks" not in str(result)
    assert "transactions" not in result


@pytest.mark.asyncio
async def test_generic_question_words_do_not_match_other_merchants(activity_repositories) -> None:
    result = await relevant_activity.build_relevant_activity_context(
        object(), uuid4(), "Show my transactions from Fresh Market", date(2026, 9, 20)
    )
    assert result["matching_activity"]["transaction_count"] == 1
    assert result["matching_activity"]["net_amount"] == "-80.00"
    assert "Fresh Market" not in str(result)


@pytest.mark.asyncio
async def test_specific_amount_and_period_narrow_transaction_details(activity_repositories) -> None:
    result = await relevant_activity.build_relevant_activity_context(
        object(), uuid4(), "Which transaction was $80 last month?", date(2026, 9, 20)
    )
    assert result["period"]["label"] == "last month"
    assert result["matching_activity"]["transaction_count"] == 1
    assert result["matching_activity"]["net_amount"] == "-80.00"
    assert "Fresh Market" not in str(result)


@pytest.mark.asyncio
async def test_exact_day_expenses_select_day_and_budget_facts(activity_repositories) -> None:
    result = await relevant_activity.build_relevant_activity_context(
        object(), uuid4(), "What were my expenses on 2026-09-08?", date(2026, 9, 20)
    )
    assert result["period"]["start"] == "2026-09-08"
    assert result["period"]["end"] == "2026-09-08"
    assert result["budget_totals"]["net_spending_in_period"] == "12.50"


@pytest.mark.asyncio
async def test_activity_defaults_to_configured_financial_date(activity_repositories, monkeypatch) -> None:
    monkeypatch.setattr(relevant_activity, "financial_today", lambda: date(2026, 9, 20))
    result = await relevant_activity.build_relevant_activity_context(
        object(), uuid4(), "What were my expenses this month?"
    )
    assert result["period"]["start"] == "2026-09-01"
    assert result["period"]["end"] == "2026-09-20"


@pytest.mark.asyncio
async def test_duration_number_is_not_mistaken_for_an_amount(activity_repositories) -> None:
    result = await relevant_activity.build_relevant_activity_context(
        object(), uuid4(), "Show my transactions for the last 3 months", date(2026, 9, 20)
    )
    assert result["period"]["label"] == "last 3 months"
    assert result["matching_activity"]["transaction_count"] == 3


@pytest.mark.asyncio
async def test_period_spending_question_sends_category_totals_without_raw_transactions(activity_repositories) -> None:
    result = await relevant_activity.build_relevant_activity_context(
        object(), uuid4(), "How much did I spend last month?", date(2026, 9, 20)
    )
    assert result["period"]["label"] == "last month"
    assert result["budget_totals"]["scope"] == "all active categories"
    assert "transactions" not in result


@pytest.mark.asyncio
async def test_follow_up_comparison_includes_monthly_category_history(activity_repositories) -> None:
    result = await relevant_activity.build_relevant_activity_context(
        object(),
        uuid4(),
        "Compare to other previous months\nPrior user request: spending on Dining this month",
        date(2026, 9, 20),
    )

    assert result["period"]["label"] == "trailing 12 months"
    history = result["budget_monthly_history"]
    assert "Drinks & Dining" not in str(result)
    assert history["months"][-2] == {
        "month": "2026-08", "net_spending": "0.00", "transaction_count": 0,
        "month_to_date": False,
    }
    assert history["months"][-1] == {
        "month": "2026-09", "net_spending": "47.50", "transaction_count": 2,
        "month_to_date": True,
    }
    assert "transactions" not in result


@pytest.mark.asyncio
async def test_average_past_expenditure_uses_completed_category_months(activity_repositories) -> None:
    result = await relevant_activity.build_relevant_activity_context(
        object(),
        uuid4(),
        "Look at my average transaction expenditure in past months\n"
        "Prior user request: spending on Groceries",
        date(2026, 9, 20),
        [date(2026, 8, 1)],
    )

    history = result["budget_monthly_history"]
    assert "Groceries" not in str(result)
    assert history["average_monthly_spending_completed_months"] == "80.00"
    assert history["completed_month_count"] == 1
    assert [month["month"] for month in history["months"]] == ["2026-08", "2026-09"]


@pytest.mark.asyncio
async def test_current_category_overrides_prior_follow_up_topic(activity_repositories) -> None:
    result = await relevant_activity.build_relevant_activity_context(
        object(),
        uuid4(),
        "Compare Dining over past months\nPrior user request: spending on Groceries",
        date(2026, 9, 20),
        [date(2026, 8, 1)],
    )

    assert result["budget_totals"]["monthly_budget"] == "500.00"

@pytest.mark.asyncio
async def test_chart_interval_includes_both_dates_and_all_pages(activity_repositories):
    dining, _ = activity_repositories
    repo = relevant_activity.TransactionRepository(None)
    rows = [transaction("Cafe", "-1", date(2026, 9, 22), category_id=dining) for _ in range(2000)]
    earlier = transaction("Refund", "20", date(2026, 9, 1), category_id=dining)
    earlier.type = TransactionType.TRANSFER
    repo.list_for_user.side_effect = [(rows, 2001), ([*rows, earlier], 2001)]
    result = await relevant_activity.build_relevant_activity_context(
        object(), uuid4(), "Show transactions and cash flow from 2026-09-01 through 2026-09-22", date(2026, 9, 22)
    )
    assert result["period"]["end"] == "2026-09-22"
    assert result["chart_cash_flow"]["assigned_spending"] == "1980.00"
    assert result["matching_activity"]["budget_counted_expense"] == "1980.00"
    assert not result["ledger_sample_incomplete"]
    assert "Cafe" not in str(result)

@pytest.mark.asyncio
async def test_context_reconciles_overdraft_manual_debt_linked_overpayment_and_portfolio(monkeypatch):
    import json
    from app.ai import context
    from app.domain.entities import Account, FinancialSnapshot, PlanningProfile, User
    from app.domain.enums import AccountType
    from app.services.activity_history import ActivityHistory

    uid = uuid4()
    accounts = [Account(uuid4(), uid, "private", AccountType(kind), Decimal(value))
                for kind, value in [("depository", "-50"), ("loan", "200"), ("credit", "30"),
                                    ("investment", "1000"), ("retirement", "500")]]
    accounts[2].institution_id = uuid4()
    snapshot = FinancialSnapshot(User(uid, "private", "private"), PlanningProfile(uid), accounts)
    monkeypatch.setattr(context, "load_budget_activity_summary",
                        AsyncMock(return_value=(ActivityHistory([], []), (Decimal(0), Decimal(0)))))
    payload = json.loads(await context.build_user_financial_context(None, snapshot))
    summary = payload["summary"]
    assert summary["total_assets"] == "1480.00"
    assert summary["total_liabilities"] == "200.00"
    assert summary["net_worth"] == "1280.00"
    assert summary["retirement_account_balance"] == "500.00"
    assert summary["projection_starting_portfolio"] == "1500.00"
    assert "private" not in str(payload)
