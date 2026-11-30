"""Ограничение частоты: скользящее окно (журнал меток времени) в памяти процесса.

Ключи: "ip:<addr>", "user:<id>", "<bucket>:<id>". Сервер рассчитан на один
процесс (SQLite), поэтому хранения в памяти достаточно.
"""

from __future__ import annotations

import time
from collections import deque
from typing import Callable

from .config import RateLimit


class SlidingWindowLimiter:
    def __init__(self, clock: Callable[[], float] = time.monotonic):
        self._clock = clock
        self._hits: dict[str, deque[float]] = {}

    def hit(self, key: str, rule: RateLimit) -> float | None:
        """Учесть запрос. None — можно; иначе число секунд до освобождения окна."""
        now = self._clock()
        bucket = self._hits.get(key)
        if bucket is None:
            bucket = self._hits[key] = deque()
        edge = now - rule.window
        while bucket and bucket[0] <= edge:
            bucket.popleft()
        if len(bucket) >= rule.limit:
            return max(0.001, bucket[0] + rule.window - now)
        bucket.append(now)
        return None

    def purge(self, max_window: float = 3600) -> None:
        edge = self._clock() - max_window
        for key in [k for k, v in self._hits.items() if not v or v[-1] <= edge]:
            del self._hits[key]

    def reset(self) -> None:
        self._hits.clear()
