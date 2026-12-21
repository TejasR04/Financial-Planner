"""Small, dependency-free calendar for regular US equity market closes.

Holiday rules follow the NYSE calendar: https://www.nyse.com/trade/hours-calendars
"""

from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo


_NEW_YORK = ZoneInfo("America/New_York")
_CLOSE = time(16, 0)


def _nth_weekday(year: int, month: int, weekday: int, occurrence: int) -> date:
    first = date(year, month, 1)
    return first + timedelta(days=(weekday - first.weekday()) % 7 + 7 * (occurrence - 1))


def _last_weekday(year: int, month: int, weekday: int) -> date:
    last = date(year + (month == 12), month % 12 + 1, 1) - timedelta(days=1)
    return last - timedelta(days=(last.weekday() - weekday) % 7)


def _observed_fixed(day: date, *, new_year: bool = False) -> date | None:
    if day.weekday() == 5:  # Saturday: NYSE observes Friday, except New Year's Day.
        return None if new_year else day - timedelta(days=1)
    if day.weekday() == 6:
        return day + timedelta(days=1)
    return day


def _easter_sunday(year: int) -> date:
    """Gregorian Easter date, using the Meeus/Jones/Butcher computus."""
    a = year % 19
    b, c = divmod(year, 100)
    d, e = divmod(b, 4)
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = divmod(c, 4)
    correction = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * correction) // 451
    month, day = divmod(h + correction - 7 * m + 114, 31)
    return date(year, month, day + 1)


def _full_day_holidays(year: int) -> set[date]:
    holidays = {
        _nth_weekday(year, 1, 0, 3),  # Martin Luther King Jr. Day
        _nth_weekday(year, 2, 0, 3),  # Washington's Birthday
        _easter_sunday(year) - timedelta(days=2),  # Good Friday
        _last_weekday(year, 5, 0),  # Memorial Day
        _nth_weekday(year, 9, 0, 1),  # Labor Day
        _nth_weekday(year, 11, 3, 4),  # Thanksgiving
    }
    for month, day, new_year in ((1, 1, True), (7, 4, False), (12, 25, False)):
        observed = _observed_fixed(date(year, month, day), new_year=new_year)
        if observed is not None:
            holidays.add(observed)
    if year >= 2022:
        observed = _observed_fixed(date(year, 6, 19))
        if observed is not None:
            holidays.add(observed)
    return holidays


def _is_full_day_holiday(day: date) -> bool:
    return day in _full_day_holidays(day.year)


def latest_completed_close(captured_at: datetime) -> date:
    """Return the date of the most recent completed regular NYSE close.

    ``captured_at`` must be timezone-aware. Regular sessions close at 4:00 PM
    America/New_York; early closes are intentionally outside this calendar.
    """
    if captured_at.tzinfo is None or captured_at.utcoffset() is None:
        raise ValueError("captured_at must be timezone-aware")

    local = captured_at.astimezone(_NEW_YORK)
    candidate = local.date()
    if local.time().replace(tzinfo=None) < _CLOSE or candidate.weekday() >= 5 or _is_full_day_holiday(candidate):
        candidate -= timedelta(days=1)
    while candidate.weekday() >= 5 or _is_full_day_holiday(candidate):
        candidate -= timedelta(days=1)
    return candidate
