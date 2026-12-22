from decimal import Decimal

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, get_db
from app.domain.entities import IncomeSource, User
from app.domain.enums import DebtPayoffStrategy
from app.persistence.repositories.account_repository import AccountRepository
from app.persistence.repositories.income_source_repository import IncomeSourceRepository
from app.persistence.repositories.liability_repository import LiabilityRepository
from app.persistence.activity_history import load_budget_activity_summary
from app.persistence.repositories.user_repository import UserRepository
from app.schemas.simulation import (
    CashFlowMonthPointResponse,
    CashFlowSimulationRequest,
    CashFlowSimulationResponse,
    DebtOptimizationRequest,
    DebtOptimizationResponse,
    MonteCarloSimulationRequest,
    MonteCarloSimulationResponse,
    NetWorthSimulationRequest,
    NetWorthSimulationResponse,
    NetWorthYearPointResponse,
    RetirementSimulationRequest,
    RetirementSimulationResponse,
)
from app.services.cash_flow_projection_service import CashFlowProjectionService
from app.services.debt_optimization_service import DebtOptimizationService
from app.services.net_worth_projection_service import NetWorthProjectionService
from app.services.retirement_projection_service import RetirementProjectionService
from app.simulation.assumptions import PlanningAssumptions
from app.simulation.monte_carlo import run_monte_carlo

router = APIRouter(prefix="/simulations", tags=["simulations"])

retirement_service = RetirementProjectionService()
net_worth_service = NetWorthProjectionService()
cash_flow_service = CashFlowProjectionService()
debt_service = DebtOptimizationService()


def _debt_plan_paid_off(liabilities, payoff_order: list[str]) -> bool:
    """Zero starting balances require no payoff event and are already paid."""
    positive_starting_debts = sum(
        1 for liability in liabilities if (liability.principal or Decimal("0")) > 0
    )
    return len(payoff_order) == positive_starting_debts


@router.post("/retirement", response_model=RetirementSimulationResponse)
async def simulate_retirement(
    body: RetirementSimulationRequest, current_user: User = Depends(get_current_user)
) -> RetirementSimulationResponse:
    assumptions = PlanningAssumptions(
        current_age=body.current_age,
        retirement_age=body.retirement_age,
        life_expectancy_age=body.life_expectancy_age,
        expected_return=body.expected_return,
        inflation_rate=body.inflation_rate,
        withdrawal_rate=body.withdrawal_rate,
    )
    result = retirement_service.project(
        current_retirement_balance=body.current_retirement_balance,
        annual_contribution=body.annual_contribution,
        assumptions=assumptions,
        annual_spending_target=body.annual_spending_target,
    )
    return RetirementSimulationResponse(
        projected_balance_at_retirement=result.projected_balance_at_retirement,
        annual_sustainable_withdrawal=result.annual_sustainable_withdrawal,
        monthly_sustainable_withdrawal=result.monthly_sustainable_withdrawal,
        is_feasible=result.is_feasible,
        shortfall_or_surplus=result.shortfall_or_surplus,
        years_to_retirement=assumptions.years_to_retirement,
    )


@router.post("/net-worth", response_model=NetWorthSimulationResponse)
async def simulate_net_worth(
    body: NetWorthSimulationRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> NetWorthSimulationResponse:
    accounts = await AccountRepository(db).list_for_user(current_user.id)

    assumptions = PlanningAssumptions(
        current_age=body.current_age,
        retirement_age=body.retirement_age,
        expected_return=body.expected_return,
        inflation_rate=body.inflation_rate,
    )
    result = net_worth_service.project(
        accounts=accounts,
        assumptions=assumptions,
        years=body.years,
        annual_net_contribution=body.annual_net_contribution,
    )
    return NetWorthSimulationResponse(
        net_worth_today=result.net_worth_today,
        projected_net_worth_at_horizon=result.projected_net_worth_at_horizon,
        series=[
            NetWorthYearPointResponse(
                year_index=p.year_index, age=p.age, assets=p.assets, liabilities=p.liabilities, net=p.net
            )
            for p in result.series
        ],
    )


@router.post("/cash-flow", response_model=CashFlowSimulationResponse)
async def simulate_cash_flow(
    body: CashFlowSimulationRequest, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
) -> CashFlowSimulationResponse:
    from decimal import Decimal
    from uuid import uuid4
    from fastapi import HTTPException

    history, (categorized_income, monthly_expenses) = await load_budget_activity_summary(
        db, current_user.id
    )
    if not history.months:
        raise HTTPException(422, "A completed month of transaction history is needed for an average-based outlook. The current month and the first partial month are excluded.")
    income_sources = [source for source in await IncomeSourceRepository(db).list_for_user(current_user.id) if source.active]
    uses_categorized_income = body.income_basis == "take_home" and categorized_income > 0
    if uses_categorized_income:
        income_sources = [
            IncomeSource(
                id=uuid4(),
                user_id=current_user.id,
                name="Average categorized income",
                annual_amount=categorized_income * 12,
                growth_rate=Decimal("0"),
            )
        ]
    if not income_sources:
        raise HTTPException(422, "Categorize recent deposits as income or add an active planning income source before generating an outlook.")
    if monthly_expenses < 0:
        raise HTTPException(422, "Historical refunds exceed expenses; there is no representative spending average for an outlook.")
    profile = await UserRepository(db).get_planning_profile(current_user.id)
    result = cash_flow_service.project(
        income_sources=income_sources,
        monthly_expenses=monthly_expenses,
        months=body.months,
        inflation_rate=profile.inflation_rate,
        income_basis=body.income_basis,
        estimated_effective_tax_rate=body.estimated_effective_tax_rate,
    )
    return CashFlowSimulationResponse(
        series=[
            CashFlowMonthPointResponse(
                month_index=p.month_index, income=p.income, expenses=p.expenses, net=p.net
            )
            for p in result.series
        ],
        average_monthly_surplus=result.average_monthly_surplus,
        projected_savings_rate=result.projected_savings_rate,
        income_source=(
            f"Average positive classified income over {history.label}"
            if uses_categorized_income
            else "Saved planning income sources adjusted by the supplied effective tax rate"
            if body.income_basis == "gross"
            else "Saved planning take-home income sources"
        ),
        expense_source=(
            f"Average categorized budget spending over {history.label}; "
            "includes categorized transfer offsets and excludes partial months, "
            "ignored transactions, and card payments"
        ),
        income_basis=result.income_basis,
    )


@router.post("/monte-carlo", response_model=MonteCarloSimulationResponse)
async def simulate_monte_carlo(
    body: MonteCarloSimulationRequest, current_user: User = Depends(get_current_user)
) -> MonteCarloSimulationResponse:
    result = run_monte_carlo(
        starting_balance=body.starting_balance,
        annual_contribution=body.annual_contribution,
        expected_return=body.expected_return,
        return_volatility=body.return_volatility,
        years=body.years,
        starting_age=body.current_age,
        target_balance=body.target_balance,
        trials=body.trials,
        seed=body.seed,
        annual_fee_rate=body.annual_fee_rate,
    )
    return MonteCarloSimulationResponse(
        trials=result.trials,
        success_rate=result.success_rate,
        median_ending_balance=result.median_ending_balance,
        p10_ending_balance=result.p10_ending_balance,
        p90_ending_balance=result.p90_ending_balance,
        seed=result.seed,
        success_metric=result.success_metric,
        model_version=result.model_version,
        percentile_method=result.percentile_method,
        estimate_disclosure="Modeled success frequency under stated assumptions; not a calibrated probability or guarantee.",
        exclusions=(["taxes"] if body.annual_fee_rate > 0 else ["taxes", "investment fees", "advisory fees"]),
    )


@router.post("/debt-optimization", response_model=DebtOptimizationResponse)
async def simulate_debt_optimization(
    body: DebtOptimizationRequest, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
) -> DebtOptimizationResponse:
    liabilities = []
    names = {}
    for account_id in body.account_ids:
        account = await AccountRepository(db).get_for_user(current_user.id, account_id)
        details = await LiabilityRepository(db).get_for_user_account(current_user.id, account_id)
        if (
            not account.is_outstanding_debt
            or details is None
            or details.interest_rate is None
            or details.minimum_payment is None
        ):
            from fastapi import HTTPException
            raise HTTPException(422, f"{account.name} needs an APR and minimum payment before payoff planning.")
        details.principal = abs(account.balance)
        liabilities.append(details)
        names[str(len(liabilities) - 1)] = account.name
    strategy = DebtPayoffStrategy(body.strategy)
    plan = debt_service.optimize(
        liabilities=liabilities, extra_monthly_payment=body.extra_monthly_payment, strategy=strategy
    )
    paid_off = _debt_plan_paid_off(liabilities, plan.payoff_order)
    return DebtOptimizationResponse(
        strategy=plan.strategy.value,
        months_to_debt_free=plan.months_to_debt_free,
        total_interest_paid=plan.total_interest_paid,
        payoff_order=[names[i] for i in plan.payoff_order],
        paid_off=paid_off,
        warning=None if paid_off else "The balances were not paid off within the 600-month calculation limit.",
    )
