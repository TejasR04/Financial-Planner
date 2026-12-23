"""Exercise a synthetic Plaid Sandbox payload through the SDK adapter and refresh."""
from contextlib import asynccontextmanager
from datetime import date
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, call
from uuid import uuid4

import pytest

from app.domain.entities import Institution
from app.domain.enums import AccountType, AssetClass, ProviderType, TransactionStatus, TransactionType
from app.persistence.repositories.transaction_repository import TransactionRepository
from app.providers.plaid_client import PlaidClient
from app.providers.plaid_provider import PlaidProvider


POSTED_DATE = date(2026, 11, 17)


def _account(account_id, account_type, subtype, current, available):
    return SimpleNamespace(
        account_id=account_id, name=account_id.title(), official_name=None,
        type=account_type, subtype=subtype, mask="1234",
        balances=SimpleNamespace(iso_currency_code="USD", current=current, available=available),
    )


def _transaction(transaction_id, account_id, amount, category, *, pending=False, pending_id=None):
    return SimpleNamespace(
        transaction_id=transaction_id, account_id=account_id, amount=amount,
        date=POSTED_DATE, name=transaction_id, merchant_name=None,
        personal_finance_category=SimpleNamespace(detailed=category),
        pending=pending, pending_transaction_id=pending_id,
    )


def _page(cursor, *, added=(), modified=(), removed=(), has_more=False):
    return SimpleNamespace(
        added=added, modified=modified, removed=removed, next_cursor=cursor, has_more=has_more,
    )


def _query_result(rows=()):
    return SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: rows))


@asynccontextmanager
async def _savepoint():
    yield


@pytest.mark.asyncio
async def test_sandbox_refresh_applies_paginated_transaction_lifecycle_and_holdings():
    user_id = uuid4()
    institution = Institution(id=uuid4(), user_id=user_id, name="Sandbox Demo Bank", provider=ProviderType.PLAID)
    accounts = [
        _account("checking", "depository", "checking", 4225.71, 4150.00),
        _account("card", "credit", "credit card", 612.34, 5387.66),
        _account("brokerage", "investment", "brokerage", 6731.25, None),
    ]
    grocery = "FOOD_AND_DRINK_GROCERIES"
    payroll = _transaction("payroll", "checking", -2050.00, "INCOME_WAGES")
    pending = _transaction("pending-grocery", "card", 74.52, grocery, pending=True)
    posted = _transaction("posted-grocery", "card", 76.82, grocery, pending_id="pending-grocery")
    refund = _transaction("grocery-refund", "card", -12.12, grocery)
    sdk = Mock()
    sdk.accounts_get.return_value = SimpleNamespace(accounts=accounts)
    sdk.transactions_sync.side_effect = [
        _page("initial", added=[payroll, pending]),
        _page(
            "page-2", added=[posted], removed=[SimpleNamespace(transaction_id="pending-grocery")], has_more=True,
        ),
        _page("complete", added=[refund], modified=[_transaction("payroll", "checking", -2100.00, "INCOME_WAGES")]),
    ]
    sdk.investments_holdings_get.return_value = SimpleNamespace(
        accounts=[accounts[2]],
        securities=[SimpleNamespace(
            security_id="sandbox-etf", ticker_symbol="VTI", name="Vanguard Total Stock Market ETF",
            type="etf", is_cash_equivalent=False,
        )],
        holdings=[SimpleNamespace(
            account_id="brokerage", security_id="sandbox-etf", quantity=25,
            cost_basis=6000.00, institution_value=6731.25, institution_price=269.25,
            institution_price_as_of=POSTED_DATE,
        )],
    )
    provider, session, account_ids, accounts_by_external_id = _sandbox_provider(
        institution, accounts, sdk, [None, "initial"],
    )

    session.execute.side_effect = [_query_result(), _query_result()]
    initial = await provider._refresh_institution(user_id, institution, apply_loan_automation=False)
    payroll_row, pending_row = (added.args[0] for added in session.add.call_args_list)
    assert (initial.accounts_synced, initial.transactions_created, initial.holdings_synced) == (3, 2, 1)
    assert (payroll_row.amount, payroll_row.type) == (Decimal("2050.00"), TransactionType.INCOME.value)
    assert (pending_row.amount, pending_row.status) == (Decimal("-74.52"), TransactionStatus.PENDING.value)
    assert "cursor" not in sdk.transactions_sync.call_args.args[0]

    session.add.reset_mock()
    session.execute.reset_mock()
    session.execute.side_effect = [_query_result([payroll_row]), _query_result(), _query_result([pending_row.id])]
    refreshed = await provider._refresh_institution(user_id, institution, apply_loan_automation=False)

    assert refreshed.status == "healthy"
    assert (refreshed.transactions_created, refreshed.transactions_updated, refreshed.transactions_removed) == (2, 1, 1)
    assert (payroll_row.account_id, payroll_row.amount) == (account_ids["checking"], Decimal("2100.00"))
    posted_row, refund_row = (added.args[0] for added in session.add.call_args_list)
    assert (posted_row.account_id, posted_row.external_transaction_id) == (account_ids["card"], "posted-grocery")
    assert (posted_row.amount, posted_row.status) == (Decimal("-76.82"), TransactionStatus.CLEARED.value)
    assert (refund_row.amount, refund_row.type) == (Decimal("12.12"), TransactionType.EXPENSE.value)
    removal = session.execute.await_args.args[0].compile()
    assert ["pending-grocery"] in removal.params.values()
    assert [request.args[0].cursor for request in sdk.transactions_sync.call_args_list[1:]] == ["initial", "page-2"]
    assert provider._institutions.mark_sync_success.await_args_list == [
        call(institution.id, "initial"), call(institution.id, "complete"),
    ]

    saved_accounts = accounts_by_external_id.values()
    assert {account.external_account_id: (account.type, account.balance) for account in saved_accounts} == {
        "checking": (AccountType.DEPOSITORY, Decimal("4225.71")),
        "card": (AccountType.CREDIT, Decimal("-612.34")),
        "brokerage": (AccountType.INVESTMENT, Decimal("6731.25")),
    }
    holding_account_ids, (holding,) = provider._holdings.replace_for_accounts.await_args.args
    assert holding_account_ids == [account_ids["brokerage"]]
    assert holding.account_id == account_ids["brokerage"]
    assert (holding.symbol, holding.asset_class, holding.provider_security_id) == ("VTI", AssetClass.UNCLASSIFIED, "sandbox-etf")
    assert (holding.quantity, holding.cost_basis, holding.last_price, holding.market_value, holding.as_of) == (
        Decimal("25"), Decimal("6000.00"), Decimal("269.25"), Decimal("6731.25"), POSTED_DATE,
    )


def _sandbox_provider(institution, accounts, sdk, cursors):
    client = PlaidClient.__new__(PlaidClient)
    client._client = sdk

    # Run the real transaction repository with mocked SQL responses and capture
    # the rows it creates and updates.
    session = SimpleNamespace(begin_nested=_savepoint, execute=AsyncMock(), flush=AsyncMock(), add=Mock())
    provider = PlaidProvider.__new__(PlaidProvider)
    provider.session = session
    provider._client = client
    provider._institutions = SimpleNamespace(
        get_decrypted_access_token=AsyncMock(return_value="synthetic-sandbox-token"),
        get_sync_cursor=AsyncMock(side_effect=cursors),
        lock_for_sync=AsyncMock(return_value=institution),
        mark_sync_success=AsyncMock(),
    )
    account_ids = {account.account_id: uuid4() for account in accounts}
    accounts_by_external_id = {}

    def upsert_account(_, account):
        account.id = account_ids[account.external_account_id]
        accounts_by_external_id[account.external_account_id] = account
        return account

    provider._accounts = SimpleNamespace(
        upsert_from_plaid=AsyncMock(side_effect=upsert_account),
        archive_missing_from_plaid=AsyncMock(),
        list_for_institution_for_sync=AsyncMock(side_effect=lambda *_: list(accounts_by_external_id.values())),
    )
    provider._transactions = TransactionRepository(session)
    provider._budgets = SimpleNamespace(apply_category_defaults_for_user=AsyncMock())
    provider._holdings = SimpleNamespace(replace_for_accounts=AsyncMock(side_effect=lambda _, holdings: holdings))
    provider._investment_history = SimpleNamespace(
        record_for_accounts=AsyncMock(), record_holding_values=AsyncMock(),
    )

    return provider, session, account_ids, accounts_by_external_id


@pytest.mark.asyncio
@pytest.mark.parametrize("existing,has_payment", [(True, True), (False, True), (False, False)])
async def test_missing_billpay_balance_keeps_card_syncing(existing, has_payment):
    user_id = uuid4()
    bank = Institution(id=uuid4(), user_id=user_id, name="Bilt", provider=ProviderType.PLAID)
    card = _account("card", "credit", "credit card", 2319.34, 8000)
    bill = _account("billpay", "depository", "checking", 100 if existing else None, 500)
    bill.name = "BillPay Account"
    sdk = Mock()
    sdk.accounts_get.return_value = SimpleNamespace(accounts=[card, bill])
    sdk.investments_holdings_get.return_value = SimpleNamespace(accounts=[], securities=[], holdings=[])
    sdk.transactions_sync.return_value = _page("old")
    provider, _, _, saved = _sandbox_provider(bank, [card, bill], sdk, ["old"] * 3)
    provider._transactions = SimpleNamespace(apply_plaid_updates=AsyncMock(return_value=(1, 0, 0)))
    if existing:
        await provider._refresh_institution(user_id, bank, apply_loan_automation=False)
        previous = saved["billpay"]
        bill.balances.current = None
    charges = [_transaction("charge", "card", 34, "FOOD_AND_DRINK_GROCERIES")]
    if has_payment:
        charges.append(_transaction("payment", "billpay", 100, "RENT_AND_UTILITIES_RENT"))
    sdk.transactions_sync.return_value = _page("new", added=charges)
    result = await provider._refresh_institution(user_id, bank, apply_loan_automation=False)
    assert result.status == "partial" and "BillPay Account" in result.warning
    assert result.accounts_synced == 1 and saved["card"].balance == Decimal("-2319.34")
    if existing:
        assert saved["billpay"] is previous and previous.balance == Decimal("100")
    else:
        assert "billpay" not in saved
    provider._accounts.archive_missing_from_plaid.assert_awaited_with(user_id, bank.id, ["card", "billpay"])
    provider._investment_history.record_for_accounts.assert_awaited_with([saved["card"]])
    assert len(provider._transactions.apply_plaid_updates.await_args.args[0]) == (2 if existing else 1)
    expected = "old" if has_payment and not existing else "new"
    provider._institutions.mark_sync_success.assert_awaited_with(bank.id, expected, partial=True)

    bill.balances.current = 0
    recovered = await provider._refresh_institution(user_id, bank, apply_loan_automation=False)
    assert recovered.status == "healthy" and recovered.warning is None
    assert saved["billpay"].balance == Decimal("0")
    provider._institutions.mark_sync_success.assert_awaited_with(bank.id, "new")
