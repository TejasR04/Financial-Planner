"""Framework-free domain entities.

These are the objects business services operate on. They know nothing about
SQLAlchemy or FastAPI. Persistence maps ORM rows to/from these; the API
layer maps these to/from Pydantic schemas.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal
from uuid import UUID

from app.domain.enums import (
    AccountStatus,
    AccountType,
    AssetClass,
    InsightKind,
    InstitutionStatus,
    ProviderType,
    RecommendationEffort,
    RecommendationStatus,
    TransactionStatus,
    TransactionType,
)


@dataclass(slots=True)
class User:
    id: UUID
    email: str
    full_name: str
    base_currency: str = "USD"
    date_of_birth: date | None = None

    def age_on(self, as_of: date) -> int | None:
        if self.date_of_birth is None:
            return None
        years = as_of.year - self.date_of_birth.year
        if (as_of.month, as_of.day) < (self.date_of_birth.month, self.date_of_birth.day):
            years -= 1
        return years


@dataclass(slots=True)
class PlanningProfile:
    user_id: UUID
    target_retirement_age: int = 65
    target_equity_allocation: Decimal = Decimal("0.60")
    default_withdrawal_rate: Decimal = Decimal("0.04")
    include_social_security: bool = True
    expected_return: Decimal = Decimal("0.065")
    inflation_rate: Decimal = Decimal("0.028")
    target_savings_rate: Decimal | None = None
    cash_reserve_target: Decimal | None = None


@dataclass(slots=True)
class Institution:
    id: UUID
    user_id: UUID
    name: str
    provider: ProviderType
    status: InstitutionStatus = InstitutionStatus.HEALTHY
    last_synced_at: datetime | None = None
    external_item_id: str | None = None


@dataclass(slots=True)
class Account:
    id: UUID
    user_id: UUID
    name: str
    type: AccountType
    balance: Decimal
    currency: str = "USD"
    institution_id: UUID | None = None
    mask: str | None = None
    apy: Decimal | None = None
    status: AccountStatus = AccountStatus.MANUAL
    updated_at: datetime | None = None
    external_account_id: str | None = None
    archived_at: datetime | None = None
    user_archived_at: datetime | None = None
    provider_archived_at: datetime | None = None
    reported_cash_balance: Decimal | None = None
    reported_cash_is_liquid: bool = False

    @property
    def is_liability(self) -> bool:
        return self.type in (AccountType.CREDIT, AccountType.LOAN)

    @property
    def is_outstanding_debt(self) -> bool:
        """Whether this balance is currently owed by the account holder.

        Credit and loan accounts can carry positive balances when the lender
        owes the account holder (for example, a card refund or overpayment).
        """
        # Manual credit/loan rows retain the historical positive-is-debt
        # interpretation. Linked balances use the signed provider convention.
        return self.is_liability and (self.institution_id is None or self.balance < 0)


@dataclass(slots=True)
class Holding:
    id: UUID
    account_id: UUID
    symbol: str
    quantity: Decimal
    cost_basis: Decimal
    market_value: Decimal
    asset_class: AssetClass
    as_of: date
    pricing_mode: str = "manual"
    last_price: Decimal | None = None
    provider_security_id: str | None = None
    zero_basis_reported: bool = False
    provider_price_date: date | None = None

    @property
    def reported_cost_basis(self) -> Decimal | None:
        return self.cost_basis if self.cost_basis > 0 or self.zero_basis_reported else None

    @property
    def price_as_of(self) -> date | None:
        if self.last_price is None:
            return None
        # Legacy imported dates may have been filled from retrieval time.
        return self.provider_price_date if self.provider_security_id else self.as_of


@dataclass(slots=True)
class Transaction:
    id: UUID
    account_id: UUID
    posted_at: date
    merchant: str
    category: str
    amount: Decimal
    type: TransactionType
    status: TransactionStatus = TransactionStatus.CLEARED
    external_transaction_id: str | None = None
    budget_category_id: UUID | None = None
    budget_category_name: str | None = None
    ignored_from_budget: bool = False
    account_name: str | None = None
    account_archived: bool = False
    is_duplicate_bilt_housing_charge: bool = False

    @property
    def bank_managed(self) -> bool:
        return self.external_transaction_id is not None



@dataclass(slots=True)
class IncomeSource:
    id: UUID
    user_id: UUID
    name: str
    annual_amount: Decimal
    growth_rate: Decimal = Decimal("0.03")
    active: bool = True


@dataclass(slots=True)
class Liability:
    id: UUID
    account_id: UUID
    principal: Decimal | None
    interest_rate: Decimal | None
    term_months: int | None
    minimum_payment: Decimal | None
    origination_date: date | None


@dataclass(slots=True)
class Recommendation:
    id: UUID
    user_id: UUID
    title: str
    body: str
    category: str
    impact_value: Decimal
    effort: RecommendationEffort
    confidence: float
    status: RecommendationStatus = RecommendationStatus.NEW
    generated_at: datetime | None = None


@dataclass(slots=True)
class Insight:
    id: UUID
    user_id: UUID
    kind: InsightKind
    text: str
    meta: str
    generated_at: datetime | None = None


@dataclass(slots=True)
class FinancialSnapshot:
    """Everything a service needs to compute a projection or recommendation,
    assembled once per request so services never touch the DB themselves."""
    user: User
    profile: PlanningProfile
    accounts: list[Account] = field(default_factory=list)
    holdings: list[Holding] = field(default_factory=list)
    liabilities: list[Liability] = field(default_factory=list)
    income_sources: list[IncomeSource] = field(default_factory=list)
    as_of: date = field(default_factory=date.today)

    @property
    def net_worth(self) -> Decimal:
        return sum((-abs(a.balance) if a.is_outstanding_debt else a.balance for a in self.accounts), Decimal("0"))

    @property
    def liquid_assets(self) -> Decimal:
        return calculate_liquid_assets(self.accounts, self.holdings)


def calculate_liquid_assets(accounts: list[Account], holdings: list[Holding]) -> Decimal:
    from app.domain.enums import AccountType as AT
    depository_cash = sum(
        (a.balance for a in accounts if a.type == AT.DEPOSITORY and a.balance > 0),
        Decimal("0"),
    )
    investment_accounts = {
        account.id: account for account in accounts
        if account.type in (AT.INVESTMENT, AT.RETIREMENT)
    }
    brokerage_cash = sum(
        (
            holding.market_value
            for holding in holdings
            if holding.account_id in investment_accounts
            and investment_accounts[holding.account_id].type == AT.INVESTMENT
            and investment_accounts[holding.account_id].reported_cash_balance is None
            and holding.asset_class == AssetClass.CASH
            and holding.market_value > 0
        ),
        Decimal("0"),
    )
    reported_cash = sum(
        (account.reported_cash_balance for account in investment_accounts.values()
         if account.reported_cash_is_liquid and account.reported_cash_balance is not None
         and account.reported_cash_balance > 0),
        Decimal("0"),
    )
    return depository_cash + brokerage_cash + reported_cash
