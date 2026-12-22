"""Read-only financial reporting endpoints for configured external agents."""
from datetime import date
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_db
from app.api.reporting_deps import get_reporting_user_id
from app.services.agent_summary import agent_summary
from app.services.daily_reports import (
    get_current_summary,
    get_daily_report,
)

router = APIRouter(prefix="/reports", tags=["reports"])


@router.get("/current")
async def current_financial_summary(
    user_id: UUID = Depends(get_reporting_user_id), db: AsyncSession = Depends(get_db),
) -> dict:
    return agent_summary(await get_current_summary(db, user_id))


@router.get("/daily")
async def daily_financial_report(
    date_: date = Query(alias="date"),
    wait_seconds: int = Query(default=0, ge=0, le=30),
    user_id: UUID = Depends(get_reporting_user_id),
    db: AsyncSession = Depends(get_db),
) -> dict:
    return agent_summary(await get_daily_report(db, user_id, date_, wait_seconds))
