"""Проверка Telegram WebApp initData.

https://core.telegram.org/bots/webapps#validating-data-received-via-the-web-app

secret_key = HMAC_SHA256(key="WebAppData", msg=bot_token)
data_check_string = все поля, КРОМЕ hash, в виде "key=value", отсортированные по
ключу и соединённые "\\n". Поле `signature` (Ed25519 для сторонней проверки)
в data_check_string ВХОДИТ — Telegram считает HMAC по всем полям, кроме hash.
hash = hex(HMAC_SHA256(key=secret_key, msg=data_check_string)).
"""

from __future__ import annotations

import hashlib
import hmac
import json
import re
from dataclasses import dataclass
from datetime import datetime
from urllib.parse import parse_qsl

MAX_INIT_DATA_LEN = 4096
_HEX64 = re.compile(r"[0-9a-fA-F]{64}")
FUTURE_SKEW = 60


class InitDataError(Exception):
    def __init__(self, message: str):
        super().__init__(message)
        self.message = message


@dataclass(frozen=True)
class TelegramUser:
    id: int
    first_name: str
    last_name: str | None = None
    username: str | None = None
    photo_url: str | None = None
    language_code: str | None = None


@dataclass(frozen=True)
class InitData:
    user: TelegramUser
    auth_date: int
    query_id: str | None
    raw: dict[str, str]


def secret_key(bot_token: str) -> bytes:
    return hmac.new(b"WebAppData", bot_token.encode(), hashlib.sha256).digest()


def compute_hash(fields: dict[str, str], bot_token: str) -> str:
    data_check_string = "\n".join(f"{k}={v}" for k, v in sorted(fields.items()) if k != "hash")
    return hmac.new(secret_key(bot_token), data_check_string.encode(), hashlib.sha256).hexdigest()


def validate_init_data(init_data: str, bot_token: str, ttl: int, now: datetime) -> InitData:
    if not init_data or len(init_data) > MAX_INIT_DATA_LEN:
        raise InitDataError("Откройте Маркет из Telegram")
    try:
        pairs = parse_qsl(init_data, keep_blank_values=True, strict_parsing=True)
    except ValueError as exc:
        raise InitDataError("Не получилось войти. Откройте Маркет заново") from exc
    fields: dict[str, str] = {}
    for key, value in pairs:
        if key in fields:  # дубли ключей — признак подделки
            raise InitDataError("Не получилось войти. Откройте Маркет заново")
        fields[key] = value

    received = fields.get("hash", "")
    if not _HEX64.fullmatch(received):
        raise InitDataError("Не получилось войти. Откройте Маркет заново")
    expected = compute_hash(fields, bot_token)
    if not hmac.compare_digest(expected, received.lower()):
        raise InitDataError("Не получилось войти. Откройте Маркет заново")

    raw_date = fields.get("auth_date", "")
    if not (raw_date.isascii() and raw_date.isdigit() and len(raw_date) <= 12):
        raise InitDataError("Не получилось войти. Откройте Маркет заново")
    auth_date = int(raw_date)
    ts = int(now.timestamp())
    if auth_date > ts + FUTURE_SKEW:
        raise InitDataError("Проверьте время на телефоне и откройте Маркет заново")
    if ts - auth_date > ttl:
        raise InitDataError("Сессия устарела. Откройте Маркет заново")

    user = _parse_user(fields.get("user"))
    return InitData(user=user, auth_date=auth_date, query_id=fields.get("query_id"), raw=fields)


def _parse_user(raw: str | None) -> TelegramUser:
    if not raw:
        raise InitDataError("Не получилось войти. Откройте Маркет заново")
    try:
        data = json.loads(raw)
    except ValueError as exc:
        raise InitDataError("Не получилось войти. Откройте Маркет заново") from exc
    if not isinstance(data, dict):
        raise InitDataError("Не получилось войти. Откройте Маркет заново")
    uid = data.get("id")
    if not isinstance(uid, int) or isinstance(uid, bool) or uid <= 0 or uid >= 2**53:
        raise InitDataError("Не получилось войти. Откройте Маркет заново")

    def text(name: str, limit: int) -> str | None:
        value = data.get(name)
        if not isinstance(value, str):
            return None
        value = "".join(ch for ch in value if ch.isprintable()).strip()
        return value[:limit] or None

    photo = text("photo_url", 512)
    if photo and not photo.startswith("https://"):
        photo = None
    return TelegramUser(
        id=uid,
        first_name=text("first_name", 128) or "Пользователь",
        last_name=text("last_name", 128),
        username=text("username", 64),
        photo_url=photo,
        language_code=text("language_code", 16),
    )


def sign_init_data(fields: dict[str, str], bot_token: str) -> str:
    """Собрать подписанную строку initData (для тестов и tools/make_initdata.py)."""
    from urllib.parse import urlencode

    signed = dict(fields)
    signed["hash"] = compute_hash(signed, bot_token)
    return urlencode(signed)
