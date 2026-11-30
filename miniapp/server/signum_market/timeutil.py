"""Время: всё в UTC, строки ISO-8601 с миллисекундами и суффиксом Z.

Такой формат одинаково сортируется строкой в SQLite и разбирается Date в любом
WebView (включая Safari).
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

_FMT = "%Y-%m-%dT%H:%M:%S"


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def iso(dt: datetime) -> str:
    dt = dt.astimezone(timezone.utc)
    return f"{dt.strftime(_FMT)}.{dt.microsecond // 1000:03d}Z"


def parse(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(timezone.utc)


def day_start(dt: datetime) -> datetime:
    return dt.astimezone(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)


def days_between(start: datetime, dt: datetime) -> int:
    """Номер суток dt относительно полуночи start (UTC)."""
    return (day_start(dt) - day_start(start)).days


class Clock:
    """Источник времени. В тестах сдвигается через advance()."""

    def __init__(self) -> None:
        self.offset = timedelta(0)

    def now(self) -> datetime:
        return utcnow() + self.offset

    def advance(self, seconds: float) -> None:
        self.offset += timedelta(seconds=seconds)
