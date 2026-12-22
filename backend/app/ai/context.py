"""Build the privacy-limited, user-specific context supplied to Gemini."""
from __future__ import annotations

import json
from decimal import Decimal

from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.entities import FinancialSnapshot
from app.domain.enums import AccountType, AssetClass, TransactionType
from app.persistence.activity_history import load_budget_activity_summary
from app.ai.relevant_activity import build_relevant_activity_context


def _money(value: Decimal) -> str:
    return str(value.quantize(Decimal("0.01")))


async def build_user_financial_context(
    session: AsyncSession, snapshot: FinancialSnapshot, message: str | None = None,
) -> str:
    """Return current planning facts without identifiers or transaction detail."""
    history, (monthly_income, monthly_expenses) = await load_budget_activity_summary(
        session, snapshot.user.id, snapshot.as_of
    )
    monthly_surplus = monthly_income - monthly_expenses
    has_history = bool(history.months)
    completed_months = set(history.months)
    contributions = sum(
        (
            abs(row.amount)
            for row in history.transactions
            if row.type == TransactionType.CONTRIBUTION
            and row.posted_at is not None
            and row.posted_at.replace(day=1) in completed_months
        ),
        Decimal("0"),
    )

    asset_accounts = [
        account
        for account in snapshot.accounts
        if not account.is_outstanding_debt
    ]
    liability_accounts = [account for account in snapshot.accounts if account.is_outstanding_debt]
    outstanding_account_ids = {account.id for account in liability_accounts}
    total_assets = sum((account.balance for account in asset_accounts), Decimal("0"))
    total_liabilities = sum((abs(account.balance) for account in liability_accounts), Decimal("0"))
    retirement_balance = sum(
        (
            account.balance
            for account in snapshot.accounts
            if account.type == AccountType.RETIREMENT and account.balance > 0
        ),
        Decimal("0"),
    )

    projection_balance = max(Decimal("0"), sum((
        account.balance for account in snapshot.accounts
        if account.type in (AccountType.RETIREMENT, AccountType.INVESTMENT)
    ), Decimal("0")))
    portfolio_by_asset_class: dict[AssetClass, Decimal] = {}
    for holding in snapshot.holdings:
        portfolio_by_asset_class[holding.asset_class] = (
            portfolio_by_asset_class.get(holding.asset_class, Decimal("0")) + holding.market_value
        )

    payload = {
        "as_of": snapshot.as_of.isoformat(),
        "currency": "USD",
        "display_basis": "real_today_dollars",
        "current_age": snapshot.user.age_on(snapshot.as_of),
        "planning_profile": {
            "target_retirement_age": snapshot.profile.target_retirement_age,
            "target_equity_allocation": str(snapshot.profile.target_equity_allocation),
            "default_withdrawal_rate": str(snapshot.profile.default_withdrawal_rate),
            "expected_real_return": str(snapshot.profile.expected_return),
            "inflation_rate": str(snapshot.profile.inflation_rate),
            "include_social_security": snapshot.profile.include_social_security,
        },
        "summary": {
            "net_worth": _money(snapshot.net_worth),
            "total_assets": _money(total_assets),
            "total_liabilities": _money(total_liabilities),
            "liquid_assets": _money(snapshot.liquid_assets),
            "retirement_account_balance": _money(retirement_balance),
            "projection_starting_portfolio": _money(projection_balance),
            "average_monthly_classified_income_completed_history": _money(monthly_income) if has_history else None,
            "average_monthly_budget_spending_completed_history": _money(monthly_expenses) if has_history else None,
            "average_monthly_budget_surplus_completed_history": _money(monthly_surplus) if has_history else None,
            "history_window": history.label,
            "recorded_contributions_completed_history": _money(contributions) if has_history else None,
        },
        "portfolio_value_by_asset_class": {
            asset_class.value: _money(value)
            for asset_class, value in portfolio_by_asset_class.items()
        },
        "total_annual_active_income": _money(sum(
            (source.annual_amount for source in snapshot.income_sources if source.active),
            Decimal("0"),
        )),
        "total_saved_monthly_debt_payments": _money(sum(
            (
                liability.minimum_payment for liability in snapshot.liabilities
                if liability.account_id in outstanding_account_ids and liability.minimum_payment is not None
            ),
            Decimal("0"),
        )),
    }
    if message:
        requested_activity = await build_relevant_activity_context(
            session, snapshot.user.id, message, snapshot.as_of, history.months
        )
        if requested_activity:
            payload["requested_activity"] = requested_activity
    return json.dumps(payload, separators=(",", ":"), sort_keys=True)
