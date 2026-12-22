from decimal import Decimal

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, get_db
from app.domain.entities import User
from app.domain.enums import TransactionStatus, TransactionType
from app.persistence.activity_history import load_budget_activity_summary
from app.core.financial_date import financial_today
from app.persistence.repositories.budget_repository import BudgetRepository
from app.persistence.repositories.transaction_repository import TransactionRepository
from app.schemas.activity import ActivitySummaryResponse, OverviewActivityResponse
from app.schemas.transaction import TransactionResponse
from app.services.activity_history import ActivityHistory, completed_months, shift_month
from app.services.budget_read import read_budget_inputs

router = APIRouter(prefix="/activity", tags=["activity"])


@router.get("/summary", response_model=ActivitySummaryResponse)
async def get_activity_summary(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> ActivitySummaryResponse:
    """Return the authoritative completed-month window and cash-flow averages."""
    history, (income, expenses) = await load_budget_activity_summary(db, current_user.id)
    return _summary(history, income, expenses)


@router.get("/overview", response_model=OverviewActivityResponse)
async def overview_activity(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> OverviewActivityResponse:
    """Share one ledger read between the chart, drilldowns and completed-month KPIs."""
    today = financial_today()
    month = today.replace(day=1)
    chart_start = shift_month(month, -11)
    repo = BudgetRepository(db)
    start = await repo.history_start(current_user.id)
    months = completed_months(start, today, today)
    categories = await repo.list_categories(current_user.id)
    names = {c.id: c.name for c in categories if c.active}
    rules = [rule for rule, _ in await repo.list_rules(current_user.id)]
    records = await TransactionRepository(db).overview_rows(
        current_user.id, min(chart_start, months[0]) if months else chart_start, today,
    )
    inputs = read_budget_inputs([row for row, _ in records], categories, rules)
    history = ActivityHistory(months, inputs, start)
    income, expenses = history.classified_cash_flow(inputs)
    transactions = []
    for (row, name), entry in zip(records, inputs, strict=True):
        if row.posted_at < chart_start:
            continue
        key = entry.budget_category_id
        transactions.append(TransactionResponse(
            id=row.id, account_id=row.account_id, posted_at=row.posted_at, merchant=row.merchant,
            category=row.category, amount=row.amount, type=TransactionType(entry.type), status=TransactionStatus(row.status),
            budget_category_id=key, budget_category_name=names.get(key) if key else None,
            ignored_from_budget=entry.ignored_from_budget, account_name=name,
            bank_managed=row.external_transaction_id is not None,
            is_duplicate_bilt_housing_charge=entry.is_duplicate_bilt_housing_charge,
        ))
    return OverviewActivityResponse(
        summary=_summary(history, income, expenses), active_category_ids=list(names), transactions=transactions,
    )


def _summary(history: ActivityHistory, income: Decimal, expenses: Decimal) -> ActivitySummaryResponse:
    if not history.months:
        return ActivitySummaryResponse(
            history_start=history.history_start,
            months=[],
            month_count=0,
            period_start=None,
            period_end=None,
            label=history.label,
            average_monthly_income=None,
            average_monthly_expenses=None,
            average_monthly_surplus=None,
        )

    return ActivitySummaryResponse(
        history_start=history.history_start,
        months=history.months,
        month_count=len(history.months),
        period_start=history.months[0],
        period_end=history.months[-1],
        label=history.label,
        average_monthly_income=income,
        average_monthly_expenses=expenses,
        average_monthly_surplus=income - expenses,
    )
