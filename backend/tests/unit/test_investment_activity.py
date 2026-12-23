from datetime import date
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import pytest
from sqlalchemy.dialects import postgresql

from app.core.exceptions import ProviderError
from app.persistence.repositories.investment_activity_repository import activity_for_user, store_activity
from app.providers.plaid_client import PlaidClient

DAY = date(2026, 12, 22)
START = date(2025, 1, 1)


def event(key, subtype="deposit", amount=-5000):
    return SimpleNamespace(
        investment_transaction_id=key, account_id="broker", security_id="security",
        date=DAY, type="cash" if subtype == "deposit" else "buy", subtype=subtype,
        amount=amount, iso_currency_code="USD", price=None, fees=None, quantity=None,
        name="private description",
    )


def page(*events):
    return SimpleNamespace(
        accounts=[SimpleNamespace(account_id="broker")],
        securities=[SimpleNamespace(security_id="security", ticker_symbol="VTI")],
        investment_transactions=list(events), total_investment_transactions=2,
    )


@pytest.mark.asyncio
async def test_activity_paginates_and_persists_sanitized_snapshot():
    client = PlaidClient("test", "test")
    request = Mock(side_effect=[page(event("private-id")), page(event("two", "buy", 4350))])
    client._client.investments_transactions_get = request
    data = await client.get_investment_activity("test-token", START, DAY)
    assert [call.args[0].options.offset for call in request.call_args_list] == [0, 1]
    assert request.call_args.args[0].start_date == START
    assert request.call_args.args[0].end_date == DAY
    assert [row.amount for row in data["broker"]] == [Decimal("-5000"), Decimal("4350")]
    assert data["broker"][1].symbol == "VTI"
    db = AsyncMock()
    key = uuid4()
    await store_activity(db, key, data["broker"], START, DAY)
    query = db.execute.await_args.args[0].compile(dialect=postgresql.dialect())
    assert "ON CONFLICT (account_id) DO UPDATE" in str(query)
    assert query.params["account_id"] == key
    assert "private" not in str(query.params)
    assert "test-token" not in str(query.params)

    saved = SimpleNamespace(events=query.params["events"], observed_from=START, as_of=DAY)
    owner = uuid4()
    db.execute.side_effect = [
        Mock(all=Mock(return_value=[(key, "USD", "provider-account", saved, START, DAY)])),
        Mock(all=Mock(return_value=[])),
    ]
    result = await activity_for_user(db, owner)
    assert result[0].events == data["broker"]
    assert "provider-account" not in result[0].model_dump_json()
    for call in db.execute.await_args_list[-2:]:
        sql = call.args[0].compile(dialect=postgresql.dialect())
        assert owner in sql.params.values()
        assert "accounts.archived_at IS NULL" in str(sql)


@pytest.mark.asyncio
@pytest.mark.parametrize("second", [page(), page(event("one"))])
async def test_inconsistent_pages_are_never_saved_as_complete(second):
    client = PlaidClient("test", "test")
    client._client.investments_transactions_get = Mock(side_effect=[page(event("one")), second])
    with pytest.raises(ProviderError):
        await client.get_investment_activity("test-token", START, DAY)


def test_evening_sync_uses_eastern_balance_date(monkeypatch):
    from datetime import datetime, timezone
    from app.core.financial_date import financial_date
    monkeypatch.setattr("app.core.financial_date.get_settings", lambda: SimpleNamespace(financial_timezone="America/New_York"))
    assert financial_date(datetime(2026, 12, 23, 4, 10, tzinfo=timezone.utc)) == DAY


@pytest.mark.asyncio
async def test_empty_page_covers_previous_close_but_absent_accounts_remain_unknown():
    client = PlaidClient("test", "test")
    empty = page()
    empty.total_investment_transactions = 0
    client._client.investments_transactions_get = Mock(return_value=empty)
    data = await client.get_investment_activity("test-token", START, DAY)
    assert data == {"broker": []}
    db = AsyncMock()
    key = uuid4()
    await store_activity(db, key, data["broker"], START, DAY)
    query = db.execute.await_args.args[0].compile(dialect=postgresql.dialect())
    assert query.params["observed_from"] == date(2026, 12, 21)
    legacy = SimpleNamespace(observed_from=DAY, as_of=DAY, events=[])
    db.execute.side_effect = [
        Mock(all=Mock(return_value=[(key, "USD", "broker", legacy, START, DAY),
                                    (uuid4(), "USD", "missing", None, START, DAY),
                                    (uuid4(), "USD", None, None, START, DAY)])),
        Mock(all=Mock(return_value=[])),
    ]
    synced, missing, manual = await activity_for_user(db, uuid4())
    assert synced.observed_from == date(2026, 12, 21)
    assert missing.observed_from is None and missing.source == "plaid"
    assert manual.observed_from is None and manual.source == "manual"
