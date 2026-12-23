from datetime import date, datetime
from zoneinfo import ZoneInfo

from app.core.config import get_settings


def financial_date(instant: datetime) -> date:
    return instant.astimezone(ZoneInfo(get_settings().financial_timezone)).date()


def financial_today() -> date:
    """Calendar day used for financial records, independent of server UTC time."""
    return datetime.now(ZoneInfo(get_settings().financial_timezone)).date()
