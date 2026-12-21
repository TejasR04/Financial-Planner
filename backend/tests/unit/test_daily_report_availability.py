from datetime import date
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest

from app.services import daily_reports


@pytest.mark.asyncio
async def test_missing_historical_report_is_unavailable_without_polling(monkeypatch):
    today = date(2025, 4, 10)
    monkeypatch.setattr(daily_reports, "financial_today", lambda: today)
    db = SimpleNamespace(scalar=AsyncMock(return_value=None), get=AsyncMock())

    result = await daily_reports.get_daily_report(db, uuid4(), today.replace(day=9), wait_seconds=30)

    assert result["status"] == "unavailable"
    assert result["date"] == "2025-04-09"
    db.get.assert_not_awaited()


@pytest.mark.asyncio
async def test_stranded_past_pending_report_is_unavailable_without_polling(monkeypatch):
    today = date(2025, 4, 10)
    monkeypatch.setattr(daily_reports, "financial_today", lambda: today)
    report = SimpleNamespace(id=uuid4(), status="pending")
    db = SimpleNamespace(scalar=AsyncMock(return_value=report), get=AsyncMock())

    result = await daily_reports.get_daily_report(db, uuid4(), today.replace(day=9), wait_seconds=30)

    assert result == {
        "status": "unavailable", "report_id": str(report.id), "date": "2025-04-09",
        "error": "The historical report was not captured.",
    }
    db.get.assert_not_awaited()


@pytest.mark.asyncio
async def test_today_pending_report_keeps_nonblocking_pending_response(monkeypatch):
    today = date(2025, 4, 10)
    monkeypatch.setattr(daily_reports, "financial_today", lambda: today)
    report = SimpleNamespace(id=uuid4(), status="pending")
    db = SimpleNamespace(scalar=AsyncMock(return_value=report), get=AsyncMock())

    result = await daily_reports.get_daily_report(db, uuid4(), today, wait_seconds=0)

    assert result["status"] == "pending"
    assert result["report_id"] == str(report.id)
