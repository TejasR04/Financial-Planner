"""Lifecycle contracts for the Accounts/Plaid boundary without a live bank."""
import asyncio
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from pydantic import ValidationError as PydanticValidationError

from app.core.exceptions import ProviderError
from app.domain.entities import Account, Institution
from app.domain.enums import AccountStatus, AccountType, InstitutionStatus, ProviderType
from app.providers.plaid_client import RawPlaidAccount
from app.providers import plaid_provider
from app.providers.plaid_provider import PlaidProvider
from app.persistence.repositories.account_repository import AccountRepository
from app.schemas.account import AccountCreateRequest
from app.schemas.user import PlanningProfileUpdateRequest, UserUpdateRequest


class _AsyncContext:
    async def __aenter__(self):
        return self

    async def __aexit__(self, exc_type, exc, traceback):
        return False


class _StopAfterReads(Exception):
    pass


class _StopOnEnter:
    async def __aenter__(self):
        raise _StopAfterReads

    async def __aexit__(self, exc_type, exc, traceback):
        return False


def _account(*, type_: AccountType = AccountType.DEPOSITORY, balance: str = "100") -> Account:
    return Account(
        id=uuid4(),
        user_id=uuid4(),
        name="Test account",
        type=type_,
        balance=Decimal(balance),
    )


def test_usd_is_the_only_accepted_user_and_manual_account_currency():
    assert UserUpdateRequest(base_currency="USD").base_currency == "USD"
    assert AccountCreateRequest(name="Cash", type=AccountType.DEPOSITORY, balance="10").currency == "USD"

    with pytest.raises(PydanticValidationError):
        UserUpdateRequest(base_currency="EUR")
    with pytest.raises(PydanticValidationError):
        AccountCreateRequest(name="Cash", type=AccountType.DEPOSITORY, balance="10", currency="CAD")


def test_nullable_profile_goals_can_clear_but_required_settings_cannot():
    request = PlanningProfileUpdateRequest(target_savings_rate=None, cash_reserve_target=None)
    assert request.model_dump(exclude_unset=True) == {
        "target_savings_rate": None, "cash_reserve_target": None,
    }
    with pytest.raises(PydanticValidationError):
        PlanningProfileUpdateRequest(expected_return=None)
    with pytest.raises(PydanticValidationError):
        UserUpdateRequest(full_name=None)
    assert UserUpdateRequest(date_of_birth=None).model_dump(exclude_unset=True) == {"date_of_birth": None}


def test_liability_grouping_is_type_based_not_balance_sign_based():
    assert _account(type_=AccountType.DEPOSITORY, balance="-25").is_liability is False
    assert _account(type_=AccountType.CREDIT, balance="25").is_liability is True
    assert _account(type_=AccountType.CREDIT, balance="25").is_outstanding_debt is True
    linked_credit = _account(type_=AccountType.CREDIT, balance="25")
    linked_credit.institution_id = uuid4()
    assert linked_credit.is_outstanding_debt is False
    linked_credit.balance = Decimal("0")
    assert linked_credit.is_outstanding_debt is False
    linked_credit.balance = Decimal("-25")
    assert linked_credit.is_outstanding_debt is True


@pytest.mark.asyncio
async def test_manual_credit_balance_is_normalized_to_the_liability_sign_convention():
    row = SimpleNamespace(
        id=uuid4(),
        user_id=uuid4(),
        name="Card",
        type=AccountType.CREDIT.value,
        balance=Decimal("0"),
        currency="USD",
        institution_id=None,
        mask=None,
        apy=None,
        status=AccountStatus.MANUAL.value,
        updated_at=None,
        external_account_id=None,
        archived_at=None,
    )
    repository = AccountRepository(SimpleNamespace(flush=AsyncMock()))
    repository._row_for_user = AsyncMock(return_value=row)

    updated = await repository.update_manual_for_user(row.user_id, row.id, balance=Decimal("2500"))

    assert updated.balance == Decimal("-2500")


@pytest.mark.asyncio
async def test_linked_positive_credit_balance_is_preserved_by_account_repository():
    saved = []
    repository = AccountRepository(SimpleNamespace(add=saved.append, flush=AsyncMock()))
    linked_credit = Account(
        id=uuid4(), user_id=uuid4(), name="Card credit", type=AccountType.CREDIT,
        balance=Decimal("125"), institution_id=uuid4(), external_account_id="plaid-credit",
    )

    created = await repository.create(linked_credit.user_id, linked_credit)

    assert created.balance == Decimal("125")
    assert saved[0].balance == Decimal("125")


@pytest.mark.asyncio
async def test_null_plaid_balance_aborts_refresh_before_cursor_advance():
    user_id = uuid4()
    institution = Institution(
        id=uuid4(), user_id=user_id, name="Test bank", provider=ProviderType.PLAID,
    )
    raw_account = RawPlaidAccount(
        external_account_id="plaid-account-null-balance", name="Checking",
        official_name=None, plaid_type="depository", plaid_subtype="checking",
        mask=None, currency="USD", current_balance=None, available_balance=Decimal("50"),
    )
    provider = object.__new__(PlaidProvider)
    provider.session = SimpleNamespace(begin_nested=lambda: _AsyncContext())
    provider._institutions = SimpleNamespace(
        get_decrypted_access_token=AsyncMock(return_value="access-token"),
        get_sync_cursor=AsyncMock(return_value="old-cursor"),
        lock_for_sync=AsyncMock(return_value=institution),
        mark_sync_success=AsyncMock(),
    )
    provider._accounts = SimpleNamespace(upsert_from_plaid=AsyncMock())
    provider._client = SimpleNamespace(
        get_accounts=AsyncMock(return_value=[raw_account]),
        sync_transactions=AsyncMock(return_value=SimpleNamespace(
            added_or_modified=[], removed_external_transaction_ids=[], next_cursor="new-cursor",
        )),
        get_holdings=AsyncMock(side_effect=ProviderError("Investments are unavailable")),
    )

    with pytest.raises(ProviderError, match="did not report a current balance"):
        await provider._refresh_institution(user_id, institution)

    provider._accounts.upsert_from_plaid.assert_not_awaited()
    provider._institutions.mark_sync_success.assert_not_awaited()


@pytest.mark.asyncio
@pytest.mark.parametrize("investment", [False, True])
async def test_refresh_archives_removed_accounts_and_tolerates_missing_holdings(monkeypatch, investment):
    user_id = uuid4()
    institution_id = uuid4()
    institution = Institution(
        id=institution_id,
        user_id=user_id,
        name="Test bank",
        provider=ProviderType.PLAID,
        status=InstitutionStatus.HEALTHY,
    )
    raw_account = RawPlaidAccount(
        external_account_id="plaid-account-1",
        name="Checking",
        official_name=None,
        plaid_type="depository",
        plaid_subtype="checking",
        mask="1234",
        currency="USD",
        current_balance=Decimal("125"),
        available_balance=Decimal("100"),
    )
    provider = object.__new__(PlaidProvider)
    empty_result = SimpleNamespace(all=lambda: [])
    provider.session = SimpleNamespace(
        begin_nested=lambda: _AsyncContext(), execute=AsyncMock(return_value=empty_result), flush=AsyncMock()
    )
    provider._institutions = SimpleNamespace(
        lock_for_sync=AsyncMock(return_value=institution),
        get_decrypted_access_token=AsyncMock(return_value="access-token"),
        get_sync_cursor=AsyncMock(return_value=None),
        mark_sync_success=AsyncMock(return_value=institution),
    )
    provider._accounts = SimpleNamespace(
        upsert_from_plaid=AsyncMock(),
        archive_missing_from_plaid=AsyncMock(),
    )
    provider._transactions = SimpleNamespace(apply_plaid_updates=AsyncMock(return_value=(0, 0, 0)))
    provider._budgets = SimpleNamespace(apply_merchant_rules_for_user=AsyncMock(return_value=0), apply_category_defaults_for_user=AsyncMock(return_value=0))
    provider._holdings = SimpleNamespace(replace_for_accounts=AsyncMock())
    provider._investment_history = SimpleNamespace(record_for_accounts=AsyncMock())
    provider._client = SimpleNamespace(
        get_accounts=AsyncMock(return_value=[raw_account]),
        sync_transactions=AsyncMock(
            return_value=SimpleNamespace(added_or_modified=[], removed_external_transaction_ids=[], next_cursor="cursor-1")
        ),
        get_holdings=AsyncMock(side_effect=ProviderError("Investments is unavailable")),
    )
    if investment:
        raw_account.plaid_type = "investment"
        raw_account.plaid_subtype = "brokerage"
    provider._client.get_investment_activity = AsyncMock(return_value={"plaid-account-1": [], "unknown": []})
    save = AsyncMock()
    monkeypatch.setattr(plaid_provider, "store_activity", save)
    local_id = uuid4()
    provider._account_id_map = AsyncMock(return_value={"plaid-account-1": local_id})
    loan_apply = AsyncMock()
    monkeypatch.setattr(
        plaid_provider,
        "LoanBalanceAutomationService",
        lambda _: SimpleNamespace(apply=loan_apply),
    )

    result = await provider._refresh_institution(user_id, institution)
    provider._budgets.apply_category_defaults_for_user.assert_awaited_once_with(user_id)
    loan_apply.assert_awaited_once_with(user_id)
    if investment:
        provider._client.get_investment_activity.assert_awaited_once()
        save.assert_awaited_once()
        assert save.await_args.args[1:3] == (local_id, [])
    else:
        provider._client.get_investment_activity.assert_not_awaited()
        save.assert_not_awaited()

    assert result.status == "healthy"
    assert result.holdings_synced == 0
    provider._accounts.archive_missing_from_plaid.assert_awaited_once_with(
        user_id, institution_id, ["plaid-account-1"]
    )
    provider._investment_history.record_for_accounts.assert_awaited_once()
    provider._institutions.lock_for_sync.assert_awaited_once_with(user_id, institution_id, None)
    provider._institutions.mark_sync_success.assert_awaited_once_with(institution_id, "cursor-1")


@pytest.mark.asyncio
async def test_plaid_remote_reads_start_concurrently_before_local_writes():
    user_id = uuid4()
    institution = SimpleNamespace(id=uuid4(), name="Test bank")
    started = set()
    all_started = asyncio.Event()

    async def record_start(name, result):
        started.add(name)
        if len(started) == 3:
            all_started.set()
        await asyncio.wait_for(all_started.wait(), timeout=1)
        return result

    provider = object.__new__(PlaidProvider)
    provider.session = SimpleNamespace(begin_nested=lambda: _StopOnEnter())
    provider._institutions = SimpleNamespace(
        get_decrypted_access_token=AsyncMock(return_value="access-token"),
        get_sync_cursor=AsyncMock(return_value="cursor"),
    )
    provider._client = SimpleNamespace(
        get_accounts=lambda _token: record_start("accounts", []),
        sync_transactions=lambda _token, _cursor: record_start(
            "transactions",
            SimpleNamespace(added_or_modified=[], removed_external_transaction_ids=[], next_cursor="next"),
        ),
        get_holdings=lambda _token: record_start("holdings", ([], [])),
    )

    with pytest.raises(_StopAfterReads):
        await provider._refresh_institution(user_id, institution, apply_loan_automation=False)

    assert started == {"accounts", "transactions", "holdings"}


@pytest.mark.asyncio
async def test_refresh_all_institutions_applies_loan_automation_after_every_patch(monkeypatch):
    user_id = uuid4()
    first = SimpleNamespace(id=uuid4())
    second = SimpleNamespace(id=uuid4())
    provider = object.__new__(PlaidProvider)
    provider.session = object()
    provider._institutions = SimpleNamespace(
        list_plaid_for_user=AsyncMock(return_value=[first, second]),
    )
    events = []

    async def refresh_one(_user_id, institution, *, apply_loan_automation=True):
        events.append(("refresh", institution.id, apply_loan_automation))
        return SimpleNamespace(status="healthy")

    provider._refresh_institution = AsyncMock(side_effect=refresh_one)

    async def apply_loans(applied_user_id):
        events.append(("loan_apply", applied_user_id))

    monkeypatch.setattr(
        plaid_provider,
        "LoanBalanceAutomationService",
        lambda _: SimpleNamespace(apply=apply_loans),
    )

    results = await provider.refresh(user_id)

    assert len(results) == 2
    assert events == [
        ("refresh", first.id, False),
        ("refresh", second.id, False),
        ("loan_apply", user_id),
    ]


@pytest.mark.asyncio
async def test_holdings_access_is_scoped_to_the_authenticated_user_before_refreshing():
    user_id = uuid4()
    account_id = uuid4()
    provider = object.__new__(PlaidProvider)
    provider._accounts = SimpleNamespace(get_for_user=AsyncMock())
    provider._holdings = SimpleNamespace(list_for_account=AsyncMock(return_value=[]))
    provider.refresh = AsyncMock()

    assert await provider.get_holdings(user_id, account_id) == []
    provider._accounts.get_for_user.assert_awaited_once_with(user_id, account_id)
    provider.refresh.assert_awaited_once_with(user_id)
