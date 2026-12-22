from calendar import monthrange
from datetime import date, timedelta
from uuid import UUID

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, get_db
from app.core.financial_date import financial_today
from app.domain.entities import User
from app.domain.enums import TransactionType
from app.domain.merchant_rules import normalize_merchant_rule
from app.persistence.repositories.budget_repository import BudgetRepository
from app.persistence.activity_history import load_activity_history
from app.schemas.budget import (
    BudgetCategoryCreateRequest,
    BudgetCategoryResponse,
    BudgetCategorySummaryResponse,
    BudgetCategoryUpdateRequest,
    BudgetSummaryResponse,
    MerchantRuleCreateRequest,
    MerchantRuleResponse,
    UncategorizedTransactionResponse,
    UncategorizedSpendResponse,
)
from app.services.budget_service import BudgetCategoryInput, BudgetService, BudgetTransactionInput, MerchantRuleInput, reconcile_budget, cumulative_spending

router = APIRouter(prefix="/budgets", tags=["budgets"])
service = BudgetService()


def _category_response(row) -> BudgetCategoryResponse:
    return BudgetCategoryResponse(
        id=row.id, name=row.name, group_name=row.group_name, monthly_limit=row.monthly_limit,
        sort_order=row.sort_order, active=row.active,
    )


@router.get("/categories", response_model=list[BudgetCategoryResponse])
async def list_categories(current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    rows = await BudgetRepository(db).list_categories(current_user.id)
    return [_category_response(row) for row in rows]


@router.post("/categories", response_model=BudgetCategoryResponse, status_code=status.HTTP_201_CREATED)
async def create_category(
    body: BudgetCategoryCreateRequest, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    row = await BudgetRepository(db).create_category(current_user.id, body.name, body.group_name, body.monthly_limit)
    await db.commit()
    return _category_response(row)


@router.patch("/categories/{category_id}", response_model=BudgetCategoryResponse)
async def update_category(
    category_id: UUID, body: BudgetCategoryUpdateRequest, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    row = await BudgetRepository(db).update_category(current_user.id, category_id, **body.model_dump(exclude_unset=True))
    await db.commit()
    return _category_response(row)


@router.delete("/categories/{category_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_category(
    category_id: UUID, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    await BudgetRepository(db).delete_category(current_user.id, category_id)
    await db.commit()


@router.get("/merchant-rules", response_model=list[MerchantRuleResponse])
async def list_merchant_rules(current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    rows = await BudgetRepository(db).list_rules(current_user.id)
    return [
        MerchantRuleResponse(
            id=rule.id, budget_category_id=rule.budget_category_id,
            budget_category_name=category.name if category else None,
            transaction_type=TransactionType(rule.transaction_type) if rule.transaction_type else None,
            merchant_pattern=normalize_merchant_rule(rule.merchant_pattern),
        )
        for rule, category in rows
    ]


@router.post("/merchant-rules", response_model=MerchantRuleResponse, status_code=status.HTTP_201_CREATED)
async def create_merchant_rule(
    body: MerchantRuleCreateRequest, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    repo = BudgetRepository(db)
    rule = await repo.create_rule(
        current_user.id, body.budget_category_id, body.merchant_pattern, body.transaction_type
    )
    category = (
        await repo.get_category_for_user(current_user.id, rule.budget_category_id)
        if rule.budget_category_id else None
    )
    await db.commit()
    return MerchantRuleResponse(
        id=rule.id, budget_category_id=rule.budget_category_id,
        budget_category_name=category.name if category else None,
        transaction_type=TransactionType(rule.transaction_type) if rule.transaction_type else None,
        merchant_pattern=normalize_merchant_rule(rule.merchant_pattern),
    )


@router.delete("/merchant-rules/{rule_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_merchant_rule(
    rule_id: UUID, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    await BudgetRepository(db).delete_rule(current_user.id, rule_id)
    await db.commit()


@router.get("/summary", response_model=BudgetSummaryResponse)
async def budget_summary(
    month: date | None = None, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    as_of = financial_today()
    selected_month = (month or as_of).replace(day=1)
    end = selected_month.replace(day=monthrange(selected_month.year, selected_month.month)[1])
    if selected_month == as_of.replace(day=1):
        end = as_of
    repo = BudgetRepository(db)
    await repo.apply_category_defaults_for_user(current_user.id)
    await db.commit()
    categories = await repo.list_categories(current_user.id)
    rules = await repo.list_rules(current_user.id)
    transactions = await repo.expense_transactions_for_month(current_user.id, selected_month, end)
    inputs = [BudgetTransactionInput(row.merchant, row.amount, row.status, row.budget_category_id,
              row.type, row.ignored_from_budget, row.category, row.posted_at,
              reviewed_at=row.reviewed_at, is_duplicate_bilt_housing_charge=bool(row.is_duplicate_bilt_housing_charge)) for row in transactions]
    previous_end = selected_month - timedelta(days=1)
    previous_month = previous_end.replace(day=1)
    history = await load_activity_history(db, current_user.id, selected_month)
    history_start = history.history_start
    if previous_month in history.months:
        previous_inputs = [
            row for row in history.transactions
            if row.posted_at is not None and previous_month <= row.posted_at <= previous_end
        ]
    else:
        previous_rows = await repo.expense_transactions_for_month(current_user.id, previous_month, previous_end)
        previous_inputs = [
            BudgetTransactionInput(
                row.merchant, row.amount, row.status, row.budget_category_id,
                row.type, row.ignored_from_budget, row.category, row.posted_at,
                reviewed_at=row.reviewed_at,
                is_duplicate_bilt_housing_charge=bool(row.is_duplicate_bilt_housing_charge),
            )
            for row in previous_rows
        ]
    rollups, uncategorized_spent, uncategorized_pending, uncategorized_count = service.summarize(
        [BudgetCategoryInput(row.id, row.name, row.group_name, row.monthly_limit, row.active) for row in categories],
        [MerchantRuleInput(rule.budget_category_id, rule.merchant_pattern) for rule, _ in rules if rule.budget_category_id],
        inputs,
        selected_month,
        as_of,
    )
    return BudgetSummaryResponse(
        month=selected_month,
        reconciliation=reconcile_budget(inputs),
        daily_spending=cumulative_spending(inputs, selected_month, as_of, history_start),
        previous_daily_spending=cumulative_spending(previous_inputs, previous_month, as_of, history_start),
        average_daily_spending=history.average_spending_curve(selected_month),
        average_month_count=len(history.months),
        average_period_start=history.months[0] if history.months else None,
        average_period_end=history.months[-1] if history.months else None,
        history_start=history_start,
        as_of=as_of,
        categories=[
            BudgetCategorySummaryResponse(
                budget_category_id=rollup.budget_category_id,
                name=rollup.name,
                group_name=rollup.group_name,
                budgeted=rollup.budgeted,
                spent=rollup.spent,
                pending=rollup.pending,
                remaining=rollup.remaining,
                forecast=rollup.forecast,
            )
            for rollup in rollups
        ],
        uncategorized=UncategorizedSpendResponse(
            spent=uncategorized_spent, pending=uncategorized_pending, transaction_count=uncategorized_count,
        ),
    )


@router.get("/review-queue", response_model=list[UncategorizedTransactionResponse])
async def transaction_review_queue(
    month: date | None = None, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    repo = BudgetRepository(db)
    await repo.apply_category_defaults_for_user(current_user.id)
    await db.commit()
    categories = await repo.list_categories(current_user.id)
    rules = await repo.list_rules(current_user.id)
    active_category_ids = {row.id for row in categories if row.active}
    rule_inputs = [MerchantRuleInput(rule.budget_category_id, rule.merchant_pattern) for rule, _ in rules if rule.budget_category_id]
    rows = await repo.unreviewed_transactions(current_user.id)
    result = []
    for row in rows:
        classification = service.classify_category_id(
            BudgetTransactionInput(row.merchant, row.amount, row.status, row.budget_category_id),
            rule_inputs,
            active_category_ids,
        )
        result.append(
            UncategorizedTransactionResponse(
                id=row.id,
                posted_at=row.posted_at,
                merchant=row.merchant,
                provider_category=row.category,
                amount=row.amount,
                status=row.status,
                type=row.type,
                budget_category_id=classification,
                budget_category_name=next((category.name for category in categories if category.id == classification), None),
                ignored_from_budget=row.ignored_from_budget,
            )
        )
    return result
