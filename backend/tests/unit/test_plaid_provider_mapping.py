"""Unit tests for the pure mapping logic in PlaidProvider — no network
calls, no DB. Confirms Plaid's raw account shapes translate correctly
into this app's AccountType/balance-sign conventions.
"""
from datetime import date
from decimal import Decimal
from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.core.exceptions import ProviderError
from app.domain.enums import AccountType, AssetClass, TransactionStatus, TransactionType
from app.providers.plaid_client import (
    PlaidClient,
    RawPlaidAccount,
    RawPlaidHolding,
    RawPlaidTransaction,
    _to_raw_transaction,
)
from app.providers.plaid_provider import (
    _map_account_type,
    _map_asset_class,
    _map_balance,
    _to_account_entity,
    _to_holding_entity,
    _to_transaction_entity,
)


def _raw(plaid_type: str, plaid_subtype: str | None, current_balance: Decimal | None) -> RawPlaidAccount:
    return RawPlaidAccount(
        external_account_id="acc-1",
        name="Test Account",
        official_name=None,
        plaid_type=plaid_type,
        plaid_subtype=plaid_subtype,
        mask="1234",
        currency="USD",
        current_balance=current_balance,
        available_balance=None,
    )


def test_depository_maps_to_depository():
    raw = _raw("depository", "checking", Decimal("1500.00"))
    assert _map_account_type(raw) == AccountType.DEPOSITORY


def test_401k_subtype_maps_to_retirement_even_though_investment_type():
    raw = _raw("investment", "401k", Decimal("50000.00"))
    assert _map_account_type(raw) == AccountType.RETIREMENT


def test_plain_investment_maps_to_investment():
    raw = _raw("investment", "brokerage", Decimal("20000.00"))
    assert _map_account_type(raw) == AccountType.INVESTMENT


def test_credit_balance_is_flipped_negative():
    raw = _raw("credit", "credit card", Decimal("2500.00"))
    account_type = _map_account_type(raw)
    assert account_type == AccountType.CREDIT
    assert _map_balance(raw, account_type) == Decimal("-2500.00")


def test_negative_credit_balance_becomes_positive_lender_owed_asset():
    raw = _raw("credit", "credit card", Decimal("-250.00"))
    account_type = _map_account_type(raw)
    assert _map_balance(raw, account_type) == Decimal("250.00")


def test_zero_credit_balance_stays_zero():
    raw = _raw("credit", "credit card", Decimal("0"))
    account_type = _map_account_type(raw)
    assert _map_balance(raw, account_type) == Decimal("0")


def test_mortgage_subtype_maps_to_loan_and_flips_sign():
    raw = _raw("loan", "mortgage", Decimal("310000.00"))
    account_type = _map_account_type(raw)
    assert account_type == AccountType.LOAN
    assert _map_balance(raw, account_type) == Decimal("-310000.00")


def test_negative_loan_balance_becomes_positive_lender_owed_asset():
    raw = _raw("loan", "mortgage", Decimal("-500.00"))
    account_type = _map_account_type(raw)
    assert _map_balance(raw, account_type) == Decimal("500.00")


def test_asset_balance_is_not_flipped():
    raw = _raw("depository", "savings", Decimal("8000.00"))
    account_type = _map_account_type(raw)
    assert _map_balance(raw, account_type) == Decimal("8000.00")


def test_missing_balance_is_provider_error_instead_of_fake_zero():
    raw = _raw("depository", "checking", None)
    account_type = _map_account_type(raw)
    with pytest.raises(ProviderError, match="did not report a current balance"):
        _map_balance(raw, account_type)


def test_non_usd_account_is_rejected():
    raw = _raw("depository", "checking", Decimal("1500.00"))
    raw.currency = "CAD"

    with pytest.raises(ProviderError, match="U.S. dollar"):
        _to_account_entity(uuid4(), uuid4(), raw)


def test_plaid_outflow_amount_is_inverted_for_normalized_cash_flow():
    raw = _to_raw_transaction(
        SimpleNamespace(
            transaction_id="transaction-1",
            account_id="account-1",
            date=date(2026, 7, 25),
            merchant_name=None,
            name="Payroll",
            personal_finance_category=SimpleNamespace(primary="INCOME", detailed="INCOME_WAGES"),
            amount=-2500.00,
            pending=False,
        )
    )
    assert raw.amount == Decimal("2500.0")
    assert raw.category == "INCOME_WAGES"


def test_positive_normalized_amount_is_income():
    transaction = _to_transaction_entity(
        RawPlaidTransaction(
            external_transaction_id="transaction-1",
            external_account_id="account-1",
            posted_at=date(2026, 7, 25),
            merchant="Payroll",
            category="INCOME_WAGES",
            amount=Decimal("2500.00"),
            pending=False,
        ),
        uuid4(),
        AccountType.DEPOSITORY,
    )
    assert transaction.amount == Decimal("2500.00")
    assert transaction.type == TransactionType.INCOME
    assert transaction.status == TransactionStatus.CLEARED


def test_positive_credit_card_refund_is_not_income():
    transaction = _to_transaction_entity(
        RawPlaidTransaction(
            external_transaction_id="card-refund",
            external_account_id="card-account",
            posted_at=date(2026, 9, 23),
            merchant="RAZ*SUN TV NETWORK LIMI",
            category="GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE",
            amount=Decimal("69.99"),
            pending=False,
        ),
        uuid4(),
        AccountType.CREDIT,
    )
    assert transaction.type == TransactionType.EXPENSE
    assert transaction.amount == Decimal("69.99")


def test_transfer_category_is_not_misclassified_as_income():
    transaction = _to_transaction_entity(
        RawPlaidTransaction(
            external_transaction_id="transaction-2",
            external_account_id="account-1",
            posted_at=date(2026, 7, 25),
            merchant="Brokerage transfer",
            category="TRANSFER_IN_ACCOUNT_TRANSFER",
            amount=Decimal("100.00"),
            pending=True,
        ),
        uuid4(),
        AccountType.DEPOSITORY,
    )
    assert transaction.type == TransactionType.TRANSFER
    assert transaction.status == TransactionStatus.PENDING


def test_credit_card_payment_has_distinct_non_cash_flow_type():
    transaction = _to_transaction_entity(
        RawPlaidTransaction(
            external_transaction_id="transaction-3",
            external_account_id="account-1",
            posted_at=date(2026, 7, 25),
            merchant="Autopay Payment",
            category="LOAN_PAYMENTS_CREDIT_CARD_PAYMENT",
            amount=Decimal("1200.00"),
            pending=False,
        ),
        uuid4(),
        AccountType.CREDIT,
    )
    assert transaction.type == TransactionType.CREDIT_CARD_PAYMENT


def test_bilt_card_payment_has_distinct_type_even_when_provider_calls_it_income():
    transaction = _to_transaction_entity(
        RawPlaidTransaction(
            external_transaction_id="transaction-4",
            external_account_id="account-1",
            posted_at=date(2026, 7, 25),
            merchant="Payment - Bilt Housing",
            category="INCOME",
            amount=Decimal("2100.00"),
            pending=False,
        ),
        uuid4(),
        AccountType.CREDIT,
    )
    assert transaction.type == TransactionType.CREDIT_CARD_PAYMENT


@pytest.mark.parametrize("merchant,account_type,expected", [
    ("Bilt Housing Payment", AccountType.CREDIT, TransactionType.CREDIT_CARD_PAYMENT),
    (" bilt housing payment ", AccountType.CREDIT, TransactionType.CREDIT_CARD_PAYMENT),
    ("Bilt Card - HOUSING Withdrawal WITHDRAWAL", AccountType.DEPOSITORY, TransactionType.EXPENSE),
])
def test_bilt_housing_card_leg_is_not_a_second_rent_expense(merchant, account_type, expected):
    raw = RawPlaidTransaction(
        external_transaction_id="bilt-housing", external_account_id="account-1",
        posted_at=date(2026, 10, 2), merchant=merchant,
        category="RENT_AND_UTILITIES_RENT", amount=Decimal("-2100"), pending=False,
    )
    assert _to_transaction_entity(raw, uuid4(), account_type).type == expected


@pytest.mark.parametrize("security_type", ["etf", "mutual fund"])
def test_fund_wrapper_does_not_establish_equity_exposure(security_type):
    raw = RawPlaidHolding(
        external_account_id="account-1",
        symbol="VTI",
        quantity=Decimal("10"),
        cost_basis=Decimal("2000"),
        market_value=Decimal("2500"),
        security_type=security_type,
        is_cash_equivalent=False,
        as_of=date(2026, 7, 25),
        last_price=Decimal("250"),
    )
    holding = _to_holding_entity(raw, uuid4())
    assert _map_asset_class(raw) == AssetClass.UNCLASSIFIED
    assert holding.asset_class == AssetClass.UNCLASSIFIED
    assert holding.last_price == Decimal("250")


@pytest.mark.asyncio
async def test_plaid_holding_keeps_institution_unit_price():
    price_date = date(2026, 9, 25)
    client = PlaidClient.__new__(PlaidClient)
    client._client = SimpleNamespace(investments_holdings_get=lambda _: SimpleNamespace(
        securities=[SimpleNamespace(security_id="security-1", ticker_symbol="VTI", name="VTI",
                                     type="etf", is_cash_equivalent=False)],
        holdings=[SimpleNamespace(account_id="account-1", security_id="security-1", quantity=2,
                                  cost_basis=400, institution_value=500, institution_price=250,
                                  institution_price_as_of=price_date)],
        accounts=[SimpleNamespace(account_id="account-1")],
    ))
    _, holdings = await client.get_holdings("token")
    assert holdings[0].last_price == Decimal("250")
    assert holdings[0].as_of == price_date
    assert _to_holding_entity(holdings[0], uuid4()).price_as_of == price_date


@pytest.mark.asyncio
@pytest.mark.parametrize("basis,known_zero", [(None, False), (0, True)])
async def test_missing_quote_date_and_basis_provenance(basis, known_zero):
    client = PlaidClient.__new__(PlaidClient)
    client._client = SimpleNamespace(investments_holdings_get=lambda _: SimpleNamespace(
        securities=[SimpleNamespace(security_id="fund", ticker_symbol="FUND", name="Bond Fund",
                                    type="etf", is_cash_equivalent=False)],
        holdings=[SimpleNamespace(account_id="a", security_id="fund", quantity=2,
                                  cost_basis=basis, institution_value=500, institution_price=250,
                                  institution_price_as_of=None)],
        accounts=[SimpleNamespace(account_id="a")],
    ))
    _, raw = await client.get_holdings("token")
    holding = _to_holding_entity(raw[0], uuid4())
    assert holding.price_as_of is None
    assert holding.zero_basis_reported is known_zero
    assert holding.asset_class == AssetClass.UNCLASSIFIED


@pytest.mark.parametrize("description, category, expected", [
    ("POS REFUND Retailer", "GENERAL_MERCHANDISE", TransactionType.EXPENSE),
    ("Debit-card refund", "OTHER", TransactionType.EXPENSE),
    ("Retailer", "PURCHASE_REFUND", TransactionType.EXPENSE),
    ("Refund", "OTHER", TransactionType.INCOME),
    ("Tax refund", "INCOME_TAX_REFUND", TransactionType.INCOME),
    ("Payroll POS refund", "OTHER", TransactionType.INCOME),
    ("Merchant refund", "INCOME_WAGES", TransactionType.INCOME),
    ("Merchant refund", "TRANSFER_IN", TransactionType.TRANSFER),
])
def test_bank_refund_uses_explicit_purchase_evidence_and_keeps_pending_link(description, category, expected):
    raw = _to_raw_transaction(SimpleNamespace(
        account_id="test", transaction_id="posted", pending_transaction_id="pending", date=date(2026, 9, 3),
        merchant_name="Retailer", name=description, personal_finance_category=SimpleNamespace(detailed=category),
        amount=-25, pending=False,
    ))
    assert raw.pending_transaction_id == "pending"
    assert raw.merchant == "Retailer"
    transaction = _to_transaction_entity(raw, uuid4(), AccountType.DEPOSITORY)
    assert transaction.amount == Decimal("25") and transaction.type == expected
