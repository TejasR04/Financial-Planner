import asyncio
from datetime import date
from decimal import Decimal
from uuid import uuid4

import pytest
from sqlalchemy import delete, select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.domain.enums import AssetClass
from app.persistence.models import (
    AccountModel,
    HoldingModel,
    HoldingValueSnapshotModel,
    InvestmentValueSnapshotModel,
    UserModel,
)
from app.providers.market_data_provider import MarketPrice, MarketPriceBatch
from app.services.market_price_sync_service import MarketPriceSyncService


@pytest.mark.asyncio
async def test_concurrent_market_syncs_apply_quote_delta_once(test_engine):
    user_id = uuid4()
    account_id = uuid4()
    factory = async_sessionmaker(test_engine, expire_on_commit=False, class_=AsyncSession)
    async with factory() as session:
        session.add(UserModel(
            id=user_id,
            email=f"market-sync-{user_id}@example.com",
            hashed_password="test-only",
            full_name="Market Sync Test",
        ))
        await session.flush()
        session.add(AccountModel(
            id=account_id,
            user_id=user_id,
            institution_id=None,
            name="Investment Account",
            type="investment",
            balance=Decimal("5000.00"),
            status="manual",
        ))
        await session.flush()
        session.add(HoldingModel(
            id=uuid4(),
            account_id=account_id,
            symbol="VOO",
            quantity=Decimal("10"),
            cost_basis=Decimal("4000.00"),
            market_value=Decimal("5000.00"),
            asset_class=AssetClass.EQUITY.value,
            as_of=date(2026, 9, 20),
            pricing_mode="automatic",
        ))
        await session.commit()

    first_provider_started = asyncio.Event()
    release_first_provider = asyncio.Event()
    second_provider_started = asyncio.Event()

    class DelayedProvider:
        async def latest_prices(self, _symbols):
            first_provider_started.set()
            await release_first_provider.wait()
            return MarketPriceBatch(
                prices={"VOO": MarketPrice("VOO", Decimal("510"), date(2026, 9, 21))},
                errors={},
            )

    class ImmediateProvider:
        async def latest_prices(self, _symbols):
            second_provider_started.set()
            return MarketPriceBatch(
                prices={"VOO": MarketPrice("VOO", Decimal("510"), date(2026, 9, 21))},
                errors={},
            )

    async def sync(provider):
        async with factory() as session:
            result = await MarketPriceSyncService(session, provider).sync_user(user_id)
            await session.commit()
            return result

    async def second_sync_is_waiting_on_advisory_lock():
        async with factory() as session:
            while True:
                pending = await session.scalar(text(
                    "SELECT EXISTS (SELECT 1 FROM pg_locks "
                    "WHERE locktype = 'advisory' AND NOT granted)"
                ))
                if pending:
                    return
                await asyncio.sleep(0.01)

    try:
        first_sync = asyncio.create_task(sync(DelayedProvider()))
        await asyncio.wait_for(first_provider_started.wait(), timeout=10)
        second_sync = asyncio.create_task(sync(ImmediateProvider()))
        await asyncio.wait_for(second_sync_is_waiting_on_advisory_lock(), timeout=10)
        second_waited_for_lock = not second_provider_started.is_set()
        release_first_provider.set()
        first_result, second_result = await asyncio.wait_for(
            asyncio.gather(first_sync, second_sync), timeout=10
        )

        async with factory() as session:
            account = await session.scalar(select(AccountModel).where(AccountModel.id == account_id))

        assert account is not None
        assert account.balance == Decimal("5100.00")
        assert second_waited_for_lock
        assert (first_result.holdings_updated, second_result.holdings_updated) == (1, 1)
    finally:
        release_first_provider.set()
        async with factory() as session:
            await session.execute(delete(HoldingValueSnapshotModel).where(
                HoldingValueSnapshotModel.account_id == account_id
            ))
            await session.execute(delete(InvestmentValueSnapshotModel).where(
                InvestmentValueSnapshotModel.account_id == account_id
            ))
            await session.execute(delete(HoldingModel).where(HoldingModel.account_id == account_id))
            await session.execute(delete(AccountModel).where(AccountModel.id == account_id))
            await session.execute(delete(UserModel).where(UserModel.id == user_id))
            await session.commit()
