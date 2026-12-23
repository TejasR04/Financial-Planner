from collections import defaultdict
from datetime import date
from decimal import Decimal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, get_db
from app.core.financial_date import financial_date, financial_today
from app.domain.entities import User
from app.domain.enums import AccountType
from app.domain.holding_valuation import unrealized_gain_loss
from app.persistence.repositories.account_repository import AccountRepository
from app.persistence.repositories.holding_repository import HoldingRepository
from app.persistence.repositories.institution_repository import InstitutionRepository
from app.persistence.repositories.investment_value_snapshot_repository import InvestmentValueSnapshotRepository
from app.persistence.repositories.investment_activity_repository import activity_for_user
from app.schemas.investment_activity import AccountActivity
from app.schemas.investment import (
    InvestmentAccountResponse,
    InvestmentAccountHistoryResponse,
    InvestmentAllocationResponse,
    InvestmentDashboardResponse,
    InvestmentHoldingResponse,
    InvestmentHoldingHistoryResponse,
    InvestmentValuePointResponse,
)

router = APIRouter(prefix="/investments", tags=["investments"])
ZERO = Decimal("0")


def _display_history(rows: list[tuple[date, Decimal]], today: date) -> list[InvestmentValuePointResponse]:
    """Collapse legacy UTC-dated future snapshots into the financial day."""
    by_day: dict[date, Decimal] = {}
    for as_of, value in rows:
        if as_of <= today:
            by_day[as_of] = value
        elif today not in by_day:
            by_day[today] = value
    return [InvestmentValuePointResponse(date=as_of, value=value) for as_of, value in sorted(by_day.items())]


@router.get("/activity", response_model=list[AccountActivity])
async def get_investment_activity(
    current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
) -> list[AccountActivity]:
    return await activity_for_user(db, current_user.id)


@router.get("/accounts/history", response_model=InvestmentAccountHistoryResponse)
async def get_account_history(
    account_id: UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> InvestmentAccountHistoryResponse:
    account = await AccountRepository(db).get_for_user(current_user.id, account_id)
    if account.type not in {AccountType.INVESTMENT, AccountType.RETIREMENT}:
        raise HTTPException(404, "Investment account not found.")
    today = financial_today()
    rows = await InvestmentValueSnapshotRepository(db).account_history_for_user(current_user.id, account_id)
    rows = [(as_of, value) for as_of, value in rows if as_of < today]
    rows.append((today, account.balance))
    return InvestmentAccountHistoryResponse(account_id=account_id, history=_display_history(rows, today))


@router.get("/holdings/history", response_model=InvestmentHoldingHistoryResponse)
async def get_holding_history(
    account_id: UUID,
    symbol: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> InvestmentHoldingHistoryResponse:
    account = await AccountRepository(db).get_for_user(current_user.id, account_id)
    if account.type not in {AccountType.INVESTMENT, AccountType.RETIREMENT}:
        raise HTTPException(404, "Investment account not found.")
    normalized_symbol = symbol.strip().upper()
    if not normalized_symbol or len(normalized_symbol) > 20:
        raise HTTPException(422, "A valid holding symbol is required.")
    repository = InvestmentValueSnapshotRepository(db)
    rows = await repository.holding_history_for_user(current_user.id, account_id, normalized_symbol)
    current = [holding for holding in await HoldingRepository(db).list_for_account(account_id)
               if holding.account_id == account_id and holding.symbol.strip().upper() == normalized_symbol]
    # History aggregates a symbol inside an account. A single unit price
    # would be ambiguous if distinct provider securities share that symbol.
    latest_quote = current[0] if len(current) == 1 and getattr(current[0], "last_price", None) is not None else None
    if current:
        today = financial_today()
        latest_value = sum((holding.market_value for holding in current), ZERO)
        rows = [(as_of, value) for as_of, value in rows if as_of < today]
        rows.append((today, latest_value))
        rows.sort(key=lambda point: point[0])
    return InvestmentHoldingHistoryResponse(
        account_id=account_id,
        symbol=normalized_symbol,
        history=_display_history(rows, financial_today()),
        last_price=latest_quote.last_price if latest_quote else None,
        price_as_of=latest_quote.price_as_of if latest_quote else None,
    )


@router.get("/dashboard", response_model=InvestmentDashboardResponse)
async def get_investment_dashboard(
    current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
) -> InvestmentDashboardResponse:
    all_accounts = await AccountRepository(db).list_for_user(current_user.id)
    accounts = [account for account in all_accounts if account.type in {AccountType.INVESTMENT, AccountType.RETIREMENT}]
    account_ids = {account.id for account in accounts}
    institutions = {item.id: item for item in await InstitutionRepository(db).list_for_user(current_user.id)}
    holdings = [holding for holding in await HoldingRepository(db).list_for_user(current_user.id) if holding.account_id in account_ids]
    account_name_by_id = {account.id: account.name for account in accounts}

    total_value = sum((account.balance for account in accounts), ZERO)
    total_holdings_value = sum((holding.market_value for holding in holdings), ZERO)
    gains = {
        holding.id: unrealized_gain_loss(
            holding.symbol, holding.asset_class, holding.cost_basis, holding.market_value,
            zero_basis_reported=holding.zero_basis_reported,
        )
        for holding in holdings
    }
    eligible = [holding for holding in holdings if gains[holding.id] is not None]
    total_cost_basis = sum((holding.cost_basis for holding in eligible), ZERO)
    eligible_value = sum((holding.market_value for holding in eligible), ZERO)
    allocation_values: dict[str, Decimal] = defaultdict(lambda: ZERO)
    for holding in holdings:
        allocation_values[holding.asset_class.value] += holding.market_value
    allocation = [
        InvestmentAllocationResponse(
            asset_class=asset_class,
            market_value=value,
            weight=value / total_holdings_value if total_holdings_value else ZERO,
        )
        for asset_class, value in sorted(allocation_values.items(), key=lambda item: item[1], reverse=True)
    ]

    history_rows = await InvestmentValueSnapshotRepository(db).daily_totals_for_user(current_user.id)
    history = _display_history(history_rows, financial_today())
    # A newly linked account has no previous sync yet. Show the honest current
    # value rather than inventing a historical performance line.
    if not history and accounts:
        history = [InvestmentValuePointResponse(date=financial_today(), value=total_value)]

    return InvestmentDashboardResponse(
        total_value=total_value,
        total_holdings_value=total_holdings_value,
        total_cost_basis=total_cost_basis,
        total_gain_loss=eligible_value - total_cost_basis if eligible else None,
        gain_loss_holding_count=len(eligible),
        excluded_gain_loss_value=total_holdings_value - eligible_value,
        account_count=len(accounts),
        holding_count=len(holdings),
        accounts=[
            InvestmentAccountResponse(
                id=account.id,
                name=account.name,
                type=account.type.value,
                balance=account.balance,
                institution=institutions[account.institution_id].name if account.institution_id in institutions else None,
                updated_at=financial_date(account.updated_at) if account.updated_at else None,
            )
            for account in accounts
        ],
        holdings=[
            InvestmentHoldingResponse(
                account_id=holding.account_id,
                account_name=account_name_by_id[holding.account_id],
                symbol=holding.symbol,
                quantity=holding.quantity,
                cost_basis=holding.reported_cost_basis,
                market_value=holding.market_value,
                gain_loss=gains[holding.id],
                asset_class=holding.asset_class.value,
                as_of=holding.as_of,
                last_price=holding.last_price,
                price_as_of=holding.price_as_of,
            )
            for holding in sorted(holdings, key=lambda holding: holding.market_value, reverse=True)
        ],
        allocation=allocation,
        history=history,
    )
