from collections import defaultdict
from datetime import date, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.persistence.models import (
    AccountModel as Account,
    InvestmentActivityModel as Activity,
    InvestmentContributionAdjustmentModel as Adjustment,
    InvestmentValueSnapshotModel as Balance,
)
from app.schemas.investment_activity import AccountActivity, InvestmentEvent


async def store_activity(db: AsyncSession, account_id: UUID, events: list[InvestmentEvent],
                         start: date, end: date) -> None:
    # Replace the entire successful window atomically so corrections and removals
    # do not survive as duplicates. An initial sync may only have recent data.
    # A completed query covers the last day even when it returned no events.
    # Include its opening balance, without claiming the entire backfill is ready.
    earliest = max(start, min((event.day for event in events), default=end) - timedelta(days=1))
    statement = insert(Activity).values(
        account_id=account_id, observed_from=earliest, as_of=end,
        events=[event.model_dump(mode="json") for event in events],
    )
    await db.execute(statement.on_conflict_do_update(
        index_elements=[Activity.account_id],
        set_={"observed_from": func.greatest(start, func.least(Activity.observed_from, earliest)),
              "as_of": end, "events": statement.excluded.events},
        where=Activity.as_of <= end,
    ))


async def activity_for_user(db: AsyncSession, user_id: UUID) -> list[AccountActivity]:
    active = (Account.user_id == user_id, Account.archived_at.is_(None),
              Account.type.in_(("investment", "retirement")))
    bounds = (
        select(Balance.account_id, func.min(Balance.as_of).label("first_day"),
               func.max(Balance.as_of).label("last_day"))
        .join(Account, Account.id == Balance.account_id).where(*active)
        .group_by(Balance.account_id).subquery()
    )
    rows = await db.execute(
        select(Account.id, Account.currency, Account.external_account_id, Activity,
               bounds.c.first_day, bounds.c.last_day)
        .select_from(Account).outerjoin(Activity, Activity.account_id == Account.id)
        .outerjoin(bounds, bounds.c.account_id == Account.id).where(*active)
    )
    adjustments = await db.execute(
        select(Adjustment, Account.currency).join(Account, Account.id == Adjustment.account_id)
        .where(*active, Account.external_account_id.is_(None))
    )
    manual: dict[UUID, list[InvestmentEvent]] = defaultdict(list)
    zone = ZoneInfo(get_settings().financial_timezone)
    for item, unit in adjustments.all():
        manual[item.account_id].append(InvestmentEvent(
            day=item.applied_at.astimezone(zone).date(), kind="cash", subtype="contribution",
            amount=-item.amount, currency=unit, symbol=None,
        ))
    result = []
    for key, currency, external, activity, first, last in rows.all():
        # A manual balance edit has no matching cash-flow record. List scheduled
        # contributions, but do not claim full coverage of manual accounts.
        linked = activity if external else None
        observed = linked.observed_from if linked else None
        # Empty windows saved before this fix used the first sync date as the
        # opening boundary. That sync also queried the previous day's close.
        if linked and not linked.events and observed == linked.as_of:
            observed = linked.as_of - timedelta(days=1)
        result.append(AccountActivity(
            account_id=key, first_balance=first, last_balance=last,
            source="manual" if not external else "plaid",
            observed_from=observed if currency == "USD" else None,
            as_of=linked.as_of if linked else None,
            events=linked.events if linked else manual[key],
        ))
    return result
