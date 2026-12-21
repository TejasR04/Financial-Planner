from datetime import date, datetime, timezone

import pytest

from app.domain.market_calendar import latest_completed_close


def test_uses_regular_close_boundary_in_new_york_time():
    assert latest_completed_close(datetime.fromisoformat("2024-06-03T15:59:59-04:00")) == date(2024, 5, 31)
    assert latest_completed_close(datetime.fromisoformat("2024-06-03T16:00:00-04:00")) == date(2024, 6, 3)


def test_converts_aware_timestamp_to_new_york_before_applying_close():
    assert latest_completed_close(datetime(2024, 6, 3, 19, 59, tzinfo=timezone.utc)) == date(2024, 5, 31)
    assert latest_completed_close(datetime(2024, 6, 3, 20, 0, tzinfo=timezone.utc)) == date(2024, 6, 3)


@pytest.mark.parametrize(
    "captured_at, expected",
    [
        ("2024-06-08T15:00:00-04:00", date(2024, 6, 7)),  # Saturday
        ("2024-01-15T17:00:00-05:00", date(2024, 1, 12)),  # MLK Day
        ("2024-03-29T17:00:00-04:00", date(2024, 3, 28)),  # Good Friday
        ("2025-07-04T17:00:00-04:00", date(2025, 7, 3)),  # Independence Day
        ("2025-06-19T17:00:00-04:00", date(2025, 6, 18)),  # Juneteenth
    ],
)
def test_skips_weekends_and_full_day_exchange_holidays(captured_at, expected):
    assert latest_completed_close(datetime.fromisoformat(captured_at)) == expected


def test_rejects_naive_datetime():
    with pytest.raises(ValueError, match="timezone-aware"):
        latest_completed_close(datetime(2024, 6, 3, 16))
