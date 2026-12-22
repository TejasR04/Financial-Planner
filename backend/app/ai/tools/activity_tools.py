"""Authenticated, read-only ledger tools available to Meri during a chat."""
from __future__ import annotations

from calendar import monthrange
from dataclasses import dataclass
from datetime import date
from uuid import UUID

from pydantic import BaseModel, model_validator
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.tool_registry import registry
from app.domain.entities import Liability
from app.services.budget_read import read_budget_inputs
from app.persistence.repositories.budget_repository import BudgetRepository
from app.persistence.repositories.transaction_repository import TransactionRepository
from app.services.budget_service import BudgetCategoryInput, BudgetService


@dataclass(frozen=True)
class ActivityScope:
    session: AsyncSession
    user_id: UUID
    as_of: date | None = None
    liabilities: tuple[Liability, ...] = ()

    @property
    def today(self) -> date:
        return self.as_of or date.today()


def _period(start: date | None, end: date | None, today: date) -> tuple[date, date]:
    if start is None:
        last = end or today
        return last.replace(day=1), last
    return start, end or start


class SpendingSummaryInput(BaseModel):
    start_date: date | None = None
    end_date: date | None = None

    @model_validator(mode="after")
    def valid_period(self):
        if self.start_date and self.end_date and self.start_date > self.end_date:
            raise ValueError("start_date must be on or before end_date")
        return self


@registry.register(
    "get_spending_summary",
    "Get complete, server-calculated income and expense totals for an inclusive date range. "
    "Excludes transfers and card repayments from cash-flow totals.",
    SpendingSummaryInput,
    scoped=True,
)
async def get_spending_summary(args: SpendingSummaryInput, scope: ActivityScope) -> dict:
    start, end = _period(args.start_date, args.end_date, scope.today)
    repo = TransactionRepository(scope.session)
    _, count = await repo.list_for_user(scope.user_id, limit=1, since=start, until=end, cash_flow_only=True)
    totals = await repo.totals_for_user(scope.user_id, since=start, until=end)
    return {"period": {"start": start.isoformat(), "end": end.isoformat()},
            "matching_transaction_count": count,
            "cash_flow_totals": {key: str(value) for key, value in totals.items()}}


class BudgetSummaryInput(BaseModel):
    month: date | None = None


@registry.register(
    "get_budget_summary",
    "Get aggregate monthly budget limits and spending. Provide any day of the desired month.",
    BudgetSummaryInput,
    scoped=True,
)
async def get_budget_summary(args: BudgetSummaryInput, scope: ActivityScope) -> dict:
    month = (args.month or scope.today).replace(day=1)
    end = scope.today if month == scope.today.replace(day=1) else month.replace(day=monthrange(month.year, month.month)[1])
    repo = BudgetRepository(scope.session)
    categories = await repo.list_categories(scope.user_id)
    rules = await repo.list_rules(scope.user_id)
    rows = await repo.expense_transactions_for_month(scope.user_id, month, end)
    service = BudgetService()
    category_inputs = [BudgetCategoryInput(row.id, row.name, row.group_name, row.monthly_limit, row.active)
                       for row in categories]
    transaction_inputs = read_budget_inputs(rows, categories, [rule for rule, _ in rules])
    rollups, uncategorized_spent, uncategorized_pending, uncategorized_count = service.summarize(
        category_inputs, [], transaction_inputs, month, scope.today)
    return {
        "month": month.isoformat()[:7],
        "totals": {
            "budgeted": str(sum((row.budgeted for row in rollups), 0)),
            "category_spent": str(sum((row.spent for row in rollups), 0)),
            "category_pending": str(sum((row.pending for row in rollups), 0)),
            "budget_spending": str(
                sum((row.spent + row.pending for row in rollups), 0)
                + uncategorized_spent + uncategorized_pending
            ),
        },
        "uncategorized": {
            "spent": str(uncategorized_spent),
            "pending": str(uncategorized_pending),
            "transaction_count": uncategorized_count,
        },
    }
