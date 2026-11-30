"""Фильтр логов: вырезает секреты, если они всё же попали в сообщение или трассировку.

Основная защита — не передавать секреты в логгер вообще (пароли, коды, initData, токены).
Этот фильтр — подстраховка: токен бота может оказаться в URL Bot API внутри исключения
aiohttp, ключ ЮKassa — в заголовке Basic auth и т. п.
"""

from __future__ import annotations

import logging
import re

# /bot<id>:<token>/ в URL Bot API и голые токены вида 123456:AA…
_BOT_TOKEN_RE = re.compile(r"(?<!\d)\d{5,}:[A-Za-z0-9_-]{30,}")
# initData в заголовке Authorization: tma …
_TMA_RE = re.compile(r"(?i)\btma\s+\S+")
_HASH_RE = re.compile(r"(?i)\b(hash|signature)=[0-9A-Za-z_-]{20,}")
MASK = "[скрыто]"


class RedactingFilter(logging.Filter):
    def __init__(self, secrets: list[str] | tuple[str, ...] = ()):
        super().__init__()
        self._secrets = sorted({s for s in secrets if s and len(s) >= 8}, key=len, reverse=True)

    def redact(self, text: str) -> str:
        for secret in self._secrets:
            text = text.replace(secret, MASK)
        text = _BOT_TOKEN_RE.sub(MASK, text)
        text = _TMA_RE.sub("tma " + MASK, text)
        return _HASH_RE.sub(lambda m: f"{m.group(1)}={MASK}", text)

    def filter(self, record: logging.LogRecord) -> bool:
        try:
            message = record.getMessage()
        except Exception:  # noqa: BLE001
            return True
        record.msg = self.redact(message)
        record.args = None
        if record.exc_info and record.exc_info[1] is not None:
            # Трассировку форматируем здесь же, чтобы вычистить и её.
            record.exc_text = self.redact(logging.Formatter().formatException(record.exc_info))
            record.exc_info = None
            record.msg = f"{record.msg}\n{record.exc_text}"
            record.exc_text = None
        return True


def install(secrets: list[str]) -> RedactingFilter:
    """Повесить фильтр на все обработчики корневого логгера (вызывать после basicConfig)."""
    flt = RedactingFilter(secrets)
    for handler in logging.getLogger().handlers:
        handler.addFilter(flt)
    return flt
