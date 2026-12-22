"""SQLAlchemy ORM models. This is the only file in the codebase that should
import sqlalchemy.orm mapping constructs — everything else works with
`app.domain.entities` dataclasses. Repositories translate between the two.
"""
from __future__ import annotations

import uuid
from datetime import date, datetime, timezone
from decimal import Decimal

from sqlalchemy import Boolean, Date, DateTime, ForeignKey, Index, Integer, Numeric, String, Text, UniqueConstraint, func, text
from sqlalchemy.dialects.postgresql import JSONB, UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column, query_expression, relationship

from app.persistence.session import Base


def _uuid_pk() -> Mapped[uuid.UUID]:
    return mapped_column(PGUUID(as_uuid=True), primary_key=True, default=uuid.uuid4)


def _now() -> datetime:
    return datetime.now(timezone.utc)


class UserModel(Base):
    __tablename__ = "users"

    id: Mapped[uuid.UUID] = _uuid_pk()
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    hashed_password: Mapped[str] = mapped_column(String(255))
    full_name: Mapped[str] = mapped_column(String(255))
    base_currency: Mapped[str] = mapped_column(String(3), default="USD")
    date_of_birth: Mapped[date | None] = mapped_column(Date, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)

    profile: Mapped["PlanningProfileModel"] = relationship(back_populates="user", uselist=False)
    accounts: Mapped[list["AccountModel"]] = relationship(back_populates="user")


class RefreshSessionModel(Base):
    __tablename__ = "refresh_sessions"

    id: Mapped[uuid.UUID] = _uuid_pk()
    user_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    replaced_by_id: Mapped[uuid.UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("refresh_sessions.id"), nullable=True
    )


class PasswordResetTokenModel(Base):
    __tablename__ = "password_reset_tokens"

    id: Mapped[uuid.UUID] = _uuid_pk()
    user_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class PlanningProfileModel(Base):
    __tablename__ = "planning_profiles"

    id: Mapped[uuid.UUID] = _uuid_pk()
    user_id: Mapped[uuid.UUID] = mapped_column(PGUUID(as_uuid=True), ForeignKey("users.id"), unique=True)
    target_retirement_age: Mapped[int] = mapped_column(Integer, default=65)
    target_equity_allocation: Mapped[Decimal] = mapped_column(Numeric(5, 4), default=Decimal("0.60"))
    default_withdrawal_rate: Mapped[Decimal] = mapped_column(Numeric(5, 4), default=Decimal("0.04"))
    include_social_security: Mapped[bool] = mapped_column(Boolean, default=True)
    expected_return: Mapped[Decimal] = mapped_column(Numeric(5, 4), default=Decimal("0.065"))
    inflation_rate: Mapped[Decimal] = mapped_column(Numeric(5, 4), default=Decimal("0.028"))
    target_savings_rate: Mapped[Decimal | None] = mapped_column(Numeric(5, 4), nullable=True)
    cash_reserve_target: Mapped[Decimal | None] = mapped_column(Numeric(18, 2), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now)

    user: Mapped["UserModel"] = relationship(back_populates="profile")


class InstitutionModel(Base):
    __tablename__ = "institutions"
    __table_args__ = (UniqueConstraint("external_item_id", name="uq_institutions_external_item_id"),)

    id: Mapped[uuid.UUID] = _uuid_pk()
    user_id: Mapped[uuid.UUID] = mapped_column(PGUUID(as_uuid=True), ForeignKey("users.id"), index=True)
    name: Mapped[str] = mapped_column(String(255))
    custom_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    provider: Mapped[str] = mapped_column(String(20))
    status: Mapped[str] = mapped_column(String(20), default="healthy")
    external_item_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # Plaid access_token, Fernet-encrypted (see app/core/crypto.py). Never
    # decrypted outside PlaidProvider, never included in any API schema.
    plaid_access_token_encrypted: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Cursor for Plaid's /transactions/sync (Phase B). Stored now since the
    # column lives on the same row Phase A already creates.
    plaid_sync_cursor: Mapped[str | None] = mapped_column(Text, nullable=True)
    last_synced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class AccountModel(Base):
    __tablename__ = "accounts"

    id: Mapped[uuid.UUID] = _uuid_pk()
    user_id: Mapped[uuid.UUID] = mapped_column(PGUUID(as_uuid=True), ForeignKey("users.id"), index=True)
    institution_id: Mapped[uuid.UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("institutions.id"), nullable=True
    )
    name: Mapped[str] = mapped_column(String(255))
    custom_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    type: Mapped[str] = mapped_column(String(20))
    mask: Mapped[str | None] = mapped_column(String(8), nullable=True)
    currency: Mapped[str] = mapped_column(String(3), default="USD")
    balance: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    loan_balance_reset_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    reported_cash_balance: Mapped[Decimal | None] = mapped_column(Numeric(18, 2), nullable=True)
    reported_cash_is_liquid: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    apy: Mapped[Decimal | None] = mapped_column(Numeric(5, 2), nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="manual")
    external_account_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    # `archived_at` is the effective lifecycle state used by existing queries.
    # Keep the sources separate so a user archive survives a provider refresh
    # and a provider-retired account can be restored without losing intent.
    user_archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    provider_archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)

    user: Mapped["UserModel"] = relationship(back_populates="accounts")
    holdings: Mapped[list["HoldingModel"]] = relationship(back_populates="account")
    liability: Mapped["LiabilityModel"] = relationship(back_populates="account", uselist=False)


class HoldingModel(Base):
    __tablename__ = "holdings"
    __table_args__ = (UniqueConstraint("account_id", "provider_security_id", name="uq_holdings_account_security"),)

    id: Mapped[uuid.UUID] = _uuid_pk()
    account_id: Mapped[uuid.UUID] = mapped_column(PGUUID(as_uuid=True), ForeignKey("accounts.id"), index=True)
    symbol: Mapped[str] = mapped_column(String(20))
    quantity: Mapped[Decimal] = mapped_column(Numeric(18, 6))
    cost_basis: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    market_value: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    asset_class: Mapped[str] = mapped_column(String(20))
    as_of: Mapped[date] = mapped_column(Date)
    pricing_mode: Mapped[str] = mapped_column(String(20), default="manual", server_default="manual")
    last_price: Mapped[Decimal | None] = mapped_column(Numeric(18, 6), nullable=True)
    provider_security_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    zero_basis_reported: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    provider_price_date: Mapped[date | None] = mapped_column(Date, nullable=True)

    account: Mapped["AccountModel"] = relationship(back_populates="holdings")


class InvestmentActivityModel(Base):
    __tablename__ = "investment_activity"

    account_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("accounts.id", ondelete="CASCADE"), primary_key=True
    )
    observed_from: Mapped[date] = mapped_column(Date)
    as_of: Mapped[date] = mapped_column(Date)
    events: Mapped[list[dict]] = mapped_column(JSONB)


class InvestmentValueSnapshotModel(Base):
    """One end-of-sync value per investment or retirement account per day."""

    __tablename__ = "investment_value_snapshots"
    __table_args__ = (UniqueConstraint("account_id", "as_of", name="uq_investment_value_snapshots_account_date"),)

    id: Mapped[uuid.UUID] = _uuid_pk()
    account_id: Mapped[uuid.UUID] = mapped_column(PGUUID(as_uuid=True), ForeignKey("accounts.id"), index=True)
    as_of: Mapped[date] = mapped_column(Date, index=True)
    value: Mapped[Decimal] = mapped_column(Numeric(18, 2))


class NetWorthSnapshotModel(Base):
    """Observed totals for all active accounts on a financial calendar day."""

    __tablename__ = "net_worth_snapshots"
    __table_args__ = (UniqueConstraint("user_id", "as_of", name="uq_net_worth_snapshots_user_date"),)

    id: Mapped[uuid.UUID] = _uuid_pk()
    user_id: Mapped[uuid.UUID] = mapped_column(PGUUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True)
    as_of: Mapped[date] = mapped_column(Date, index=True)
    assets: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    liabilities: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    liquid_assets: Mapped[Decimal | None] = mapped_column(Numeric(18, 2), nullable=True)


class HoldingValueSnapshotModel(Base):
    """Observed daily market value for an account/symbol position."""

    __tablename__ = "holding_value_snapshots"
    __table_args__ = (UniqueConstraint("account_id", "symbol", "as_of", name="uq_holding_value_snapshots_account_symbol_date"),)

    id: Mapped[uuid.UUID] = _uuid_pk()
    account_id: Mapped[uuid.UUID] = mapped_column(PGUUID(as_uuid=True), ForeignKey("accounts.id"), index=True)
    symbol: Mapped[str] = mapped_column(String(20))
    as_of: Mapped[date] = mapped_column(Date, index=True)
    value: Mapped[Decimal] = mapped_column(Numeric(18, 2))


class InvestmentContributionRuleModel(Base):
    __tablename__ = "investment_contribution_rules"

    id: Mapped[uuid.UUID] = _uuid_pk()
    account_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("accounts.id", ondelete="CASCADE"), index=True
    )
    amount: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    day_of_month: Mapped[int] = mapped_column(Integer)
    next_run_date: Mapped[date] = mapped_column(Date, index=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class InvestmentContributionAdjustmentModel(Base):
    __tablename__ = "investment_contribution_adjustments"
    __table_args__ = (
        UniqueConstraint("rule_id", "scheduled_for", name="uq_investment_contribution_rule_date"),
    )

    id: Mapped[uuid.UUID] = _uuid_pk()
    rule_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("investment_contribution_rules.id", ondelete="CASCADE"), index=True
    )
    account_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("accounts.id", ondelete="CASCADE"), index=True
    )
    scheduled_for: Mapped[date] = mapped_column(Date, index=True)
    amount: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    applied_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    holdings_applied: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")


class TransactionModel(Base):
    __tablename__ = "transactions"
    __table_args__ = (
        UniqueConstraint("external_transaction_id", name="uq_transactions_external_transaction_id"),
    )

    id: Mapped[uuid.UUID] = _uuid_pk()
    account_id: Mapped[uuid.UUID] = mapped_column(PGUUID(as_uuid=True), ForeignKey("accounts.id"), index=True)
    posted_at: Mapped[date] = mapped_column(Date, index=True)
    merchant: Mapped[str] = mapped_column(String(255))
    category: Mapped[str] = mapped_column(String(100))
    amount: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    type: Mapped[str] = mapped_column(String(20))
    status: Mapped[str] = mapped_column(String(20), default="cleared")
    external_transaction_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # Stable identity for rows created through CSV import. It lets later
    # provider syncs reconcile with the imported row without confusing it
    # with a manually entered transaction.
    import_fingerprint: Mapped[str | None] = mapped_column(String(80), nullable=True)
    provider_category: Mapped[str | None] = mapped_column(String(100), nullable=True)
    provider_type: Mapped[str | None] = mapped_column(String(20), nullable=True)
    user_category_override: Mapped[str | None] = mapped_column(String(100), nullable=True)
    user_type_override: Mapped[str | None] = mapped_column(String(20), nullable=True)
    # A user-owned budget assignment. The provider's `category` remains
    # untouched so the original financial-data classification is retained.
    budget_category_id: Mapped[uuid.UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("budget_categories.id", ondelete="SET NULL"), nullable=True, index=True
    )
    ignored_from_budget: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    applied_merchant_rule_id: Mapped[uuid.UUID | None] = mapped_column(PGUUID(as_uuid=True), nullable=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    is_duplicate_bilt_housing_charge: Mapped[bool | None] = query_expression()


class BudgetCategoryModel(Base):
    __tablename__ = "budget_categories"

    id: Mapped[uuid.UUID] = _uuid_pk()
    user_id: Mapped[uuid.UUID] = mapped_column(PGUUID(as_uuid=True), ForeignKey("users.id"), index=True)
    name: Mapped[str] = mapped_column(String(100))
    group_name: Mapped[str] = mapped_column(String(100), default="Other")
    monthly_limit: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now)
    __table_args__ = (
        Index("uq_budget_categories_user_name_ci", "user_id", func.lower(name), unique=True),
    )


class MerchantBudgetRuleModel(Base):
    __tablename__ = "merchant_budget_rules"
    __table_args__ = (UniqueConstraint("user_id", "merchant_pattern", name="uq_merchant_budget_rules_user_pattern"),)

    id: Mapped[uuid.UUID] = _uuid_pk()
    user_id: Mapped[uuid.UUID] = mapped_column(PGUUID(as_uuid=True), ForeignKey("users.id"), index=True)
    budget_category_id: Mapped[uuid.UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("budget_categories.id", ondelete="CASCADE"), nullable=True, index=True
    )
    transaction_type: Mapped[str | None] = mapped_column(String(20), nullable=True)
    # Lower-cased normalized substring, e.g. "netflix".
    merchant_pattern: Mapped[str] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class IncomeSourceModel(Base):
    __tablename__ = "income_sources"

    id: Mapped[uuid.UUID] = _uuid_pk()
    user_id: Mapped[uuid.UUID] = mapped_column(PGUUID(as_uuid=True), ForeignKey("users.id"), index=True)
    name: Mapped[str] = mapped_column(String(255))
    annual_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    growth_rate: Mapped[Decimal] = mapped_column(Numeric(5, 4), default=Decimal("0.03"))
    type: Mapped[str] = mapped_column(String(20), default="salary")
    active: Mapped[bool] = mapped_column(Boolean, default=True)


class LiabilityModel(Base):
    __tablename__ = "liabilities"

    id: Mapped[uuid.UUID] = _uuid_pk()
    account_id: Mapped[uuid.UUID] = mapped_column(PGUUID(as_uuid=True), ForeignKey("accounts.id"), unique=True)
    principal: Mapped[Decimal | None] = mapped_column(Numeric(18, 2), nullable=True)
    interest_rate: Mapped[Decimal | None] = mapped_column(Numeric(6, 4), nullable=True)
    term_months: Mapped[int | None] = mapped_column(Integer, nullable=True)
    minimum_payment: Mapped[Decimal | None] = mapped_column(Numeric(18, 2), nullable=True)
    origination_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    last_interest_accrual_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    interest_start_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    interest_charged: Mapped[Decimal | None] = mapped_column(Numeric(18, 2), nullable=True)

    account: Mapped["AccountModel"] = relationship(back_populates="liability")


class LoanBalanceRuleModel(Base):
    __tablename__ = "loan_balance_rules"

    id: Mapped[uuid.UUID] = _uuid_pk()
    account_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("accounts.id", ondelete="CASCADE"), index=True
    )
    mode: Mapped[str] = mapped_column(String(20))
    amount: Mapped[Decimal | None] = mapped_column(Numeric(18, 2), nullable=True)
    frequency: Mapped[str | None] = mapped_column(String(20), nullable=True)
    next_run_date: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    merchant_pattern: Mapped[str | None] = mapped_column(String(255), nullable=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class LoanBalanceAdjustmentModel(Base):
    __tablename__ = "loan_balance_adjustments"
    __table_args__ = (
        Index(
            "uq_loan_adjustments_active_account_transaction", "account_id", "transaction_id",
            unique=True, postgresql_where=text("transaction_id IS NOT NULL AND reversed_at IS NULL"),
        ),
        Index(
            "uq_loan_adjustments_active_scheduled_event", "rule_id", "event_key",
            unique=True, postgresql_where=text("transaction_id IS NULL AND reversed_at IS NULL"),
        ),
    )

    id: Mapped[uuid.UUID] = _uuid_pk()
    rule_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("loan_balance_rules.id", ondelete="CASCADE"), index=True
    )
    account_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("accounts.id", ondelete="CASCADE"), index=True
    )
    transaction_id: Mapped[uuid.UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("transactions.id", ondelete="SET NULL"), nullable=True
    )
    event_key: Mapped[str] = mapped_column(String(255))
    amount_applied: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    source_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    applied_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    reversed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    reversal_reason: Mapped[str | None] = mapped_column(String(100), nullable=True)


class ScenarioModel(Base):
    __tablename__ = "scenarios"

    id: Mapped[uuid.UUID] = _uuid_pk()
    user_id: Mapped[uuid.UUID] = mapped_column(PGUUID(as_uuid=True), ForeignKey("users.id"), index=True)
    name: Mapped[str] = mapped_column(String(255))
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_baseline: Mapped[bool] = mapped_column(Boolean, default=False)
    retirement_age: Mapped[int] = mapped_column(Integer)
    savings_rate: Mapped[Decimal] = mapped_column(Numeric(5, 4))
    monthly_contribution: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    expected_return: Mapped[Decimal] = mapped_column(Numeric(5, 4))
    inflation_rate: Mapped[Decimal] = mapped_column(Numeric(5, 4))
    withdrawal_rate: Mapped[Decimal] = mapped_column(Numeric(5, 4))
    # If set, drives retirement feasibility + Monte Carlo instead of
    # withdrawal_rate — a monthly income target in TODAY's dollars, which
    # the projection inflates forward to the actual nominal amount needed
    # at retirement (see app/simulation/engine.py:inflate_to_future_dollars).
    desired_monthly_income_today: Mapped[Decimal | None] = mapped_column(Numeric(18, 2), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now)

    runs: Mapped[list["SimulationRunModel"]] = relationship(back_populates="scenario", passive_deletes=True)


class SimulationRunModel(Base):
    __tablename__ = "simulation_runs"

    id: Mapped[uuid.UUID] = _uuid_pk()
    scenario_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("scenarios.id", ondelete="CASCADE"), index=True
    )
    engine_version: Mapped[str] = mapped_column(String(20))
    seed: Mapped[int | None] = mapped_column(Integer, nullable=True)
    method: Mapped[str] = mapped_column(String(20), default="deterministic")
    net_worth_at_target_age: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    monthly_sustainable_withdrawal: Mapped[Decimal | None] = mapped_column(Numeric(18, 2), nullable=True)
    success_rate: Mapped[Decimal | None] = mapped_column(Numeric(5, 4), nullable=True)
    trajectory: Mapped[dict] = mapped_column(JSONB)
    # Year-by-year RETIREMENT-ACCOUNT-ONLY balance (a subset of `trajectory`,
    # which is total net worth) — lets the frontend toggle the projection
    # chart between "total net worth" and "retirement balance / income".
    retirement_trajectory: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    assumptions_snapshot: Mapped[dict] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)

    scenario: Mapped["ScenarioModel"] = relationship(back_populates="runs")


class RecommendationModel(Base):
    __tablename__ = "recommendations"

    id: Mapped[uuid.UUID] = _uuid_pk()
    user_id: Mapped[uuid.UUID] = mapped_column(PGUUID(as_uuid=True), ForeignKey("users.id"), index=True)
    title: Mapped[str] = mapped_column(String(255))
    body: Mapped[str] = mapped_column(Text)
    category: Mapped[str] = mapped_column(String(100))
    impact_value: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    effort: Mapped[str] = mapped_column(String(10))
    confidence: Mapped[float] = mapped_column(Numeric(4, 3))
    status: Mapped[str] = mapped_column(String(20), default="new")
    generated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    source_run_id: Mapped[uuid.UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("simulation_runs.id"), nullable=True
    )


class InsightModel(Base):
    __tablename__ = "insights"

    id: Mapped[uuid.UUID] = _uuid_pk()
    user_id: Mapped[uuid.UUID] = mapped_column(PGUUID(as_uuid=True), ForeignKey("users.id"), index=True)
    kind: Mapped[str] = mapped_column(String(20))
    text: Mapped[str] = mapped_column(Text)
    meta: Mapped[str] = mapped_column(String(255))
    generated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class AgentConversationModel(Base):
    __tablename__ = "agent_conversations"

    id: Mapped[uuid.UUID] = _uuid_pk()
    user_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    title: Mapped[str] = mapped_column(String(120))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, index=True)


class AgentMessageModel(Base):
    __tablename__ = "agent_messages"

    id: Mapped[uuid.UUID] = _uuid_pk()
    user_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    conversation_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("agent_conversations.id", ondelete="CASCADE"), index=True
    )
    role: Mapped[str] = mapped_column(String(16))
    content: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, index=True)


class FinancialHealthScoreModel(Base):
    __tablename__ = "financial_health_scores"

    id: Mapped[uuid.UUID] = _uuid_pk()
    user_id: Mapped[uuid.UUID] = mapped_column(PGUUID(as_uuid=True), ForeignKey("users.id"), index=True)
    overall: Mapped[int] = mapped_column(Integer)
    liquidity: Mapped[int] = mapped_column(Integer)
    diversification: Mapped[int | None] = mapped_column(Integer, nullable=True)
    debt_ratio: Mapped[int] = mapped_column(Integer)
    savings_discipline: Mapped[int] = mapped_column(Integer)
    calculated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


# Register reporting tables on the same metadata used by Alembic and tests.
from app.persistence import reporting_models as reporting_models  # noqa: E402, F401
