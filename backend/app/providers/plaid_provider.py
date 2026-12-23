"""PlaidProvider — implements FinancialDataProvider using Plaid as the
upstream source, plus the extra link-flow methods (`create_link_token`,
`link_new_institution`) that don't fit that interface since they're
onboarding operations, not periodic data reads.

The refresh path synchronizes accounts, cursor-based Transactions patches,
and current investment holdings for every linked Item.

This is the only place (besides `plaid_client.py`) that ever sees a
decrypted Plaid access token, and it never returns one — every public
method here returns domain entities or Phase-A-specific dataclasses with
no token field.
"""
from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from decimal import Decimal
from uuid import UUID, uuid4

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ProviderError
from app.core.financial_date import financial_today
from app.persistence.repositories.investment_activity_repository import store_activity
from app.domain.entities import Account, Holding, Institution, Transaction
from app.domain.cash_flow import is_card_payment
from app.domain.enums import AccountStatus, AccountType, AssetClass, TransactionStatus, TransactionType
from app.persistence.repositories.account_repository import AccountRepository
from app.persistence.repositories.budget_repository import BudgetRepository
from app.persistence.repositories.holding_repository import HoldingRepository
from app.persistence.repositories.institution_repository import InstitutionRepository
from app.persistence.repositories.investment_value_snapshot_repository import InvestmentValueSnapshotRepository
from app.persistence.repositories.transaction_repository import TransactionRepository
from app.providers.base import FinancialDataProvider
from app.providers.plaid_client import PlaidClient, RawPlaidAccount, RawPlaidHolding, RawPlaidTransaction, is_purchase_refund
from app.services.loan_balance_automation_service import LoanBalanceAutomationService

# Plaid (type, subtype) -> our AccountType. Falls back by `type` alone if
# the subtype isn't one we've special-cased.
_SUBTYPE_MAP: dict[str, AccountType] = {
    "401k": AccountType.RETIREMENT,
    "403b": AccountType.RETIREMENT,
    "457b": AccountType.RETIREMENT,
    "ira": AccountType.RETIREMENT,
    "roth": AccountType.RETIREMENT,
    "roth 401k": AccountType.RETIREMENT,
    "pension": AccountType.RETIREMENT,
    "hsa": AccountType.RETIREMENT,
    "mortgage": AccountType.LOAN,
    "student": AccountType.LOAN,
    "auto": AccountType.LOAN,
}
_TYPE_MAP: dict[str, AccountType] = {
    "depository": AccountType.DEPOSITORY,
    "investment": AccountType.INVESTMENT,
    "credit": AccountType.CREDIT,
    "loan": AccountType.LOAN,
}
_LIABILITY_TYPES = {AccountType.CREDIT, AccountType.LOAN}


@dataclass(slots=True)
class LinkTokenResult:
    link_token: str
    expiration: datetime


@dataclass(slots=True)
class LinkedInstitutionResult:
    institution: Institution
    accounts: list[Account]


@dataclass(slots=True)
class PlaidRefreshResult:
    institution_id: UUID
    institution_name: str
    status: str
    accounts_synced: int = 0
    transactions_created: int = 0
    transactions_updated: int = 0
    transactions_removed: int = 0
    holdings_synced: int = 0
    error: str | None = None
    warning: str | None = None


def _priced_accounts(accounts: list[RawPlaidAccount]) -> list[RawPlaidAccount]:
    # Available credit is not a balance. Keep omitted balances and their
    # observation times untouched. An all-null response remains a hard failure.
    priced = [a for a in accounts if a.current_balance is not None]
    if accounts and not priced:
        raise ProviderError("Plaid did not report a current balance for any account. Previous balances were retained.")
    return priced


def _map_account_type(raw: RawPlaidAccount) -> AccountType:
    if raw.plaid_subtype and raw.plaid_subtype in _SUBTYPE_MAP:
        return _SUBTYPE_MAP[raw.plaid_subtype]
    return _TYPE_MAP.get(raw.plaid_type, AccountType.DEPOSITORY)


def _map_balance(raw: RawPlaidAccount, account_type: AccountType) -> Decimal:
    if raw.current_balance is None:
        raise ProviderError(
            f"Plaid did not report a current balance for {raw.name}; sync stopped to preserve the existing balance."
        )
    balance = raw.current_balance
    # Plaid's credit and loan current balances use positive for owed to the
    # lender and negative for owed to the account holder. Meridian stores
    # liabilities as negative and lender-owed amounts as positive.
    if account_type in _LIABILITY_TYPES:
        return -balance
    return balance


class PlaidProvider(FinancialDataProvider):
    def __init__(self, session: AsyncSession, client_id: str | None, secret: str | None, environment: str = "sandbox"):
        self.session = session
        self._client = PlaidClient(client_id, secret, environment)
        self._institutions = InstitutionRepository(session)
        self._accounts = AccountRepository(session)
        self._transactions = TransactionRepository(session)
        self._budgets = BudgetRepository(session)
        self._holdings = HoldingRepository(session)
        self._investment_history = InvestmentValueSnapshotRepository(session)

    # -- Link flow (Phase A) --------------------------------------------

    async def create_link_token(
        self,
        user_id: UUID,
        institution_id: UUID | None = None,
    ) -> LinkTokenResult:
        access_token = None
        if institution_id is not None:
            access_token = await self._institutions.get_decrypted_access_token_for_user(
                institution_id,
                user_id,
            )
        result = await self._client.create_link_token(user_id, update_access_token=access_token)
        return LinkTokenResult(link_token=result.link_token, expiration=result.expiration)

    async def link_new_institution(self, user_id: UUID, public_token: str) -> LinkedInstitutionResult:
        """Exchange a Link `public_token` for an access token, persist the
        new Institution (token encrypted at rest), fetch its accounts from
        Plaid, and persist those too. Returns domain entities only.
        """
        from app.core.audit import set_audit_source
        await set_audit_source(self.session, "plaid")
        exchange = await self._client.exchange_public_token(public_token)

        existing = await self._institutions.get_by_external_item_id(exchange.item_id)
        if existing is not None:
            raise ProviderError("This institution is already linked")

        institution_name = await self._client.get_institution_name(exchange.access_token)
        institution = await self._institutions.create_from_plaid(
            user_id=user_id,
            name=institution_name,
            external_item_id=exchange.item_id,
            access_token=exchange.access_token,
        )

        raw_accounts = await self._client.get_accounts(exchange.access_token)
        accounts = [_to_account_entity(user_id, institution.id, raw) for raw in _priced_accounts(raw_accounts)]
        return LinkedInstitutionResult(institution=institution, accounts=accounts)

    # -- Refresh and FinancialDataProvider interface ----------------------

    async def refresh(self, user_id: UUID) -> list[PlaidRefreshResult]:
        """Refresh each linked Item independently so one failed bank does
        not prevent the rest of the user's portfolio from updating.
        """
        institutions = await self._institutions.list_plaid_for_user(user_id)
        results: list[PlaidRefreshResult] = []
        for institution in institutions:
            try:
                result = await self._refresh_institution(
                    user_id, institution, apply_loan_automation=False
                )
                results.append(result)
            except ProviderError as exc:
                await self._institutions.mark_sync_error(institution.id)
                results.append(
                    PlaidRefreshResult(
                        institution_id=institution.id,
                        institution_name=institution.name,
                        status="error",
                        error=str(exc),
                    )
                )
        # Apply against the complete transaction snapshot so interest is
        # accrued only after every institution's incoming payments are known.
        await LoanBalanceAutomationService(self.session).apply(user_id)
        return results

    async def refresh_institution(self, user_id: UUID, institution_id: UUID) -> PlaidRefreshResult:
        """Refresh one linked Item after verifying ownership and serializing
        cursor updates for that Item."""
        institution = await self._institutions.get_for_user(user_id, institution_id)
        if institution.provider.value != "plaid":
            raise ProviderError("Only Plaid institutions can be synced")
        try:
            return await self._refresh_institution(user_id, institution)
        except ProviderError:
            await self._institutions.mark_sync_error(institution_id)
            raise

    async def _refresh_institution(
        self,
        user_id: UUID,
        institution: Institution,
        *,
        apply_loan_automation: bool = True,
    ) -> PlaidRefreshResult:
        from app.core.audit import set_audit_source
        await set_audit_source(self.session, "plaid")
        access_token = await self._institutions.get_decrypted_access_token(institution.id)
        cursor = await self._institutions.get_sync_cursor(institution.id)

        # Complete every remote read before opening the short local write
        # savepoint or taking a row lock.
        async def optional_holdings() -> tuple[list[str] | None, list[RawPlaidHolding] | None]:
            try:
                return await self._client.get_holdings(access_token)
            except ProviderError:
                return None, None

        raw_accounts, transaction_patch, holdings_result = await asyncio.gather(
            self._client.get_accounts(access_token),
            self._client.sync_transactions(access_token, cursor),
            optional_holdings(),
        )
        holding_account_external_ids, raw_holdings = holdings_result
        investment_ids = {a.external_account_id for a in raw_accounts
                          if _map_account_type(a) in {AccountType.INVESTMENT, AccountType.RETIREMENT}}
        end = financial_today()
        start = end - timedelta(days=729)
        activity = {}
        if investment_ids:
            try:
                activity = await asyncio.wait_for(
                    self._client.get_investment_activity(access_token, start, end), timeout=45,
                )
            except Exception:
                # Optional product. Never log provider exceptions or discard
                # prior activity if permissions, pagination or the network fail.
                logging.getLogger(__name__).warning("Investment activity unavailable. Retaining the previous snapshot.")
                activity = {}

        async with self.session.begin_nested():
            locked = await self._institutions.lock_for_sync(
                user_id, institution.id, cursor
            )
            if locked is None:
                # A concurrent request advanced the cursor while these remote
                # reads were in flight. Its committed snapshot is newer; do
                # not apply this stale patch.
                return PlaidRefreshResult(
                    institution_id=institution.id,
                    institution_name=institution.name,
                    status="healthy",
                )

            priced = _priced_accounts(raw_accounts)
            missing = [a for a in raw_accounts if a.current_balance is None]
            upserted_accounts = [
                await self._accounts.upsert_from_plaid(
                    user_id,
                    _to_account_entity(user_id, institution.id, raw_account),
                )
                for raw_account in priced
            ]
            saved_accounts = [
                account for account in upserted_accounts if account is not None
            ]
            # `upsert_from_plaid` intentionally returns None for a user-hidden
            # account so it stays out of active planning views. Fetch the
            # retained rows separately so investment/retirement snapshots do
            # not develop a gap while that account is hidden.
            list_for_sync = getattr(self._accounts, "list_for_institution_for_sync", None)
            if list_for_sync is None:
                # Keep lightweight provider unit doubles written before this
                # lifecycle method backwards-compatible.
                history_accounts = saved_accounts
            else:
                current_external_ids = {
                    account.external_account_id for account in priced
                }
                history_accounts = [
                    account
                    for account in await list_for_sync(user_id, institution.id)
                    if account.external_account_id in current_external_ids
                ]
            await self._investment_history.record_for_accounts(history_accounts)
            await self._accounts.archive_missing_from_plaid(
                user_id,
                institution.id,
                [account.external_account_id for account in raw_accounts],
            )

            account_map = await self._account_id_map(user_id, institution.id)
            account_types = {raw.external_account_id: _map_account_type(raw) for raw in raw_accounts}
            # Keep transactions flowing for previously mapped accounts. If a
            # new account cannot be created, replay the idempotent patch next
            # time rather than advancing past its unseen transactions.
            deferred_ids = {a.external_account_id for a in missing} - account_map.keys()
            retry_patch = any(t.external_account_id in deferred_ids for t in transaction_patch.added_or_modified)
            transactions = [
                _to_transaction_entity(raw, account_map[raw.external_account_id], account_types[raw.external_account_id])
                for raw in transaction_patch.added_or_modified
                if raw.external_account_id in account_map
            ]
            created, updated, removed = await self._transactions.apply_plaid_updates(
                transactions, transaction_patch.removed_external_transaction_ids,
                pending_predecessors={
                    raw.external_transaction_id: raw.pending_transaction_id
                    for raw in transaction_patch.added_or_modified
                    if raw.pending_transaction_id and not raw.pending and raw.external_account_id in account_map
                },
            )
            # Persist applicable user merchant rules for newly synced
            # expenses, so their custom category is visible everywhere.
            await self._budgets.apply_category_defaults_for_user(user_id)
            if apply_loan_automation:
                await LoanBalanceAutomationService(self.session).apply(user_id)

            # Investment holdings are optional for a Transactions-linked Item.
            # A bank without Investments support must still sync balances and
            # transactions successfully.
            saved_holdings = []
            if holding_account_external_ids is not None and raw_holdings is not None:
                holding_account_ids = [
                    account_map[external_id]
                    for external_id in holding_account_external_ids
                    if external_id in account_map
                ]
                holdings = [
                    _to_holding_entity(raw, account_map[raw.external_account_id])
                    for raw in raw_holdings
                    if raw.external_account_id in account_map
                ]
                saved_holdings = await self._holdings.replace_for_accounts(
                    holding_account_ids, holdings
                )
                await self._investment_history.record_holding_values(holding_account_ids, saved_holdings)
            for key in investment_ids & account_map.keys() & activity.keys():
                await store_activity(self.session, account_map[key], activity[key], start, end)
            warning = None
            if missing:
                names = ", ".join(a.name for a in missing)
                warning = f"Plaid omitted the current balance for {names}. Other balances synced."
                if len(deferred_ids) < len(missing):
                    warning += " Previous balances were kept for affected accounts."
                if deferred_ids:
                    warning += " New accounts without balances will be retried on the next sync."
                await self._institutions.mark_sync_success(
                    institution.id, cursor if retry_patch else transaction_patch.next_cursor, partial=True,
                )
            else:
                await self._institutions.mark_sync_success(institution.id, transaction_patch.next_cursor)
        return PlaidRefreshResult(
            institution_id=institution.id,
            institution_name=institution.name,
            status="partial" if warning else "healthy",
            warning=warning,
            accounts_synced=len(priced),
            transactions_created=created,
            transactions_updated=updated,
            transactions_removed=removed,
            holdings_synced=len(saved_holdings),
        )

    async def get_accounts(self, user_id: UUID) -> list[Account]:
        await self.refresh(user_id)
        return await self._accounts.list_for_user(user_id)

    async def get_transactions(self, user_id: UUID, since: date) -> list[Transaction]:
        await self.refresh(user_id)
        return await self._transactions.list_since_for_income_expense(user_id, since)

    async def get_holdings(self, user_id: UUID, account_id: UUID) -> list[Holding]:
        await self._accounts.get_for_user(user_id, account_id)
        await self.refresh(user_id)
        return await self._holdings.list_for_account(account_id)

    async def _account_id_map(self, user_id: UUID, institution_id: UUID) -> dict[str, UUID]:
        # Include archived accounts that still belong to this live Item. A
        # user-hidden linked account must continue receiving historical
        # transaction/holding updates so restoring it does not create a gap.
        accounts = await self._accounts.list_for_institution_for_sync(user_id, institution_id)
        return {
            account.external_account_id: account.id
            for account in accounts
            if account.institution_id == institution_id and account.external_account_id is not None
        }


def _to_account_entity(user_id: UUID, institution_id: UUID, raw: RawPlaidAccount) -> Account:
    if raw.currency != "USD":
        raise ProviderError("Meridian currently supports U.S. dollar accounts only")
    account_type = _map_account_type(raw)
    return Account(
        id=uuid4(),
        user_id=user_id,
        name=raw.official_name or raw.name,
        type=account_type,
        balance=_map_balance(raw, account_type),
        currency=raw.currency,
        institution_id=institution_id,
        mask=raw.mask,
        status=AccountStatus.CONNECTED,
        external_account_id=raw.external_account_id,
    )


def _to_transaction_entity(raw: RawPlaidTransaction, account_id: UUID, account_type: AccountType) -> Transaction:
    normalized_category = raw.category.upper()
    if is_card_payment("", raw.category, raw.merchant):
        transaction_type = TransactionType.CREDIT_CARD_PAYMENT
    elif normalized_category.startswith("TRANSFER"):
        transaction_type = TransactionType.TRANSFER
    elif account_type == AccountType.CREDIT and raw.amount > 0:
        # A card credit reduces spending (refund, statement credit, rewards),
        # even when Plaid labels it as income. User overrides still win on sync.
        transaction_type = TransactionType.EXPENSE
    elif (
        raw.amount > 0 and account_type == AccountType.DEPOSITORY
        and not normalized_category.startswith("INCOME")
        and (raw.purchase_refund or is_purchase_refund(raw.merchant) or is_purchase_refund(normalized_category))
    ):
        transaction_type = TransactionType.EXPENSE
    elif raw.amount > 0:
        transaction_type = TransactionType.INCOME
    else:
        transaction_type = TransactionType.EXPENSE
    return Transaction(
        id=uuid4(),
        account_id=account_id,
        posted_at=raw.posted_at,
        merchant=raw.merchant,
        category=raw.category,
        amount=raw.amount,
        type=transaction_type,
        status=TransactionStatus.PENDING if raw.pending else TransactionStatus.CLEARED,
        external_transaction_id=raw.external_transaction_id,
    )


def _to_holding_entity(raw: RawPlaidHolding, account_id: UUID) -> Holding:
    return Holding(
        id=uuid4(),
        account_id=account_id,
        symbol=raw.symbol,
        quantity=raw.quantity,
        cost_basis=raw.cost_basis,
        market_value=raw.market_value,
        asset_class=_map_asset_class(raw),
        as_of=raw.as_of,
        last_price=raw.last_price,
        provider_security_id=raw.provider_security_id,
        zero_basis_reported=raw.zero_basis_reported,
        provider_price_date=raw.provider_price_date,
    )


def _map_asset_class(raw: RawPlaidHolding) -> AssetClass:
    from app.domain.holding_valuation import holding_asset_class

    security_type = (raw.security_type or "").lower()
    if (raw.is_cash_equivalent or security_type in {"cash", "cash equivalent", "money market"}
            or holding_asset_class(raw.symbol, AssetClass.ALTERNATIVES) == AssetClass.CASH):
        return AssetClass.CASH
    if security_type in {"fixed income", "loan"}:
        return AssetClass.FIXED_INCOME
    if security_type in {"real estate", "reit"}:
        return AssetClass.REAL_ESTATE
    if security_type in {"etf", "mutual fund"}:
        return AssetClass.UNCLASSIFIED
    if security_type == "equity":
        return AssetClass.EQUITY
    return AssetClass.ALTERNATIVES
