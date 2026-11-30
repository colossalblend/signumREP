"""Общий контекст приложения и вспомогательные функции для обработчиков."""

from __future__ import annotations

import asyncio
import json
import logging
import re
import sqlite3
from dataclasses import dataclass, field
from typing import Any, Callable, Coroutine, TypeVar

from aiohttp import web
from pydantic import BaseModel, ValidationError

from .config import Config
from .crypto import Cipher
from .db import Database
from .errors import ApiError, bad_request, forbidden, not_found, validation
from .ratelimit import SlidingWindowLimiter
from .telegram_api import TelegramAPI
from .ipatool import AccountDriver
from .timeutil import Clock
from .yookassa import YooKassa

log = logging.getLogger(__name__)


@dataclass
class Context:
    cfg: Config
    db: Database
    cipher: Cipher
    clock: Clock
    telegram: TelegramAPI
    limiter: SlidingWindowLimiter
    yookassa: YooKassa
    driver: AccountDriver
    bot_username: str = ""
    inflight: set[tuple[int, str, str]] = field(default_factory=set)
    locks: set[str] = field(default_factory=set)
    tasks: set[asyncio.Task] = field(default_factory=set)

    def spawn(self, coro: Coroutine[Any, Any, Any]) -> None:
        """Фоновая задача (уведомления в Telegram), не задерживающая ответ."""
        task = asyncio.get_running_loop().create_task(coro)
        self.tasks.add(task)
        task.add_done_callback(self._task_done)

    def _task_done(self, task: asyncio.Task) -> None:
        self.tasks.discard(task)
        if not task.cancelled() and task.exception() is not None:
            log.warning("background task failed: %s", type(task.exception()).__name__)

    async def drain(self) -> None:
        """Дождаться фоновых задач. Завершённые задачи убираются здесь же, не полагаясь на порядок
        done-callback'ов: иначе завершённая, но ещё не убранная задача заставляла цикл крутиться
        вхолостую (100% CPU при остановке сервера)."""
        while True:
            self.tasks.difference_update([t for t in self.tasks if t.done()])
            pending = list(self.tasks)
            if not pending:
                return
            await asyncio.wait(pending)


CTX = web.AppKey("signum_ctx", Context)

H = TypeVar("H", bound=Callable[..., Any])


# ── атрибуты обработчиков (читаются middleware через request.match_info.handler) ──

def public(handler: H) -> H:
    """Без initData (вебхук Telegram)."""
    handler.sm_public = True  # type: ignore[attr-defined]
    return handler


def allow_banned(handler: H) -> H:
    handler.sm_allow_banned = True  # type: ignore[attr-defined]
    return handler


def rate_bucket(name: str) -> Callable[[H], H]:
    def deco(handler: H) -> H:
        handler.sm_bucket = name  # type: ignore[attr-defined]
        return handler
    return deco


def no_idempotency(handler: H) -> H:
    """Ответ не сохраняется для повтора (например, содержит секреты)."""
    handler.sm_no_idempotency = True  # type: ignore[attr-defined]
    return handler


def handler_attr(request: web.Request, name: str, default: Any = None) -> Any:
    try:
        handler = request.match_info.handler
    except AttributeError:
        return default
    return getattr(handler, name, default)


# ── доступ к данным запроса ─────────────────────────────────────────────────

def ctx(request: web.Request) -> Context:
    return request.app[CTX]


def current_user(request: web.Request) -> sqlite3.Row:
    user = request.get("sm_user")
    if user is None:
        raise ApiError(401, "unauthorized", "Требуется вход через Telegram")
    return user


def is_admin(request: web.Request) -> bool:
    return current_user(request)["id"] in ctx(request).cfg.admin_ids


def require_admin(request: web.Request) -> sqlite3.Row:
    user = current_user(request)
    if user["id"] not in ctx(request).cfg.admin_ids:
        raise forbidden("Раздел доступен только администраторам")
    return user


_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def path_id(request: web.Request, name: str = "id") -> str:
    value = request.match_info.get(name, "")
    if not _ID_RE.match(value):
        raise not_found()
    return value


def path_int(request: web.Request, name: str = "id") -> int:
    value = request.match_info.get(name, "")
    if not value.isdigit() or len(value) > 16:
        raise not_found()
    return int(value)


M = TypeVar("M", bound=BaseModel)

FIELD_LABELS = {
    "offer_id": "предложение",
    "device": "iPhone",
    "model": "модель iPhone",
    "ios": "версия iOS",
    "reason": "причина (от 10 до 500 символов)",
    "display_name": "имя (от 2 до 40 символов)",
    "about": "о себе",
    "contact": "контакт",
    "apple_id": "Apple ID (почта)",
    "password": "пароль",
    "enabled": "включение",
    "selling": "продажа",
    "price": "цена",
    "code": "код из 6 цифр",
    "note": "комментарий",
    "title": "название",
    "bundle_id": "идентификатор приложения",
    "app_store_id": "номер в App Store",
    "developer": "разработчик",
    "category": "категория",
    "color": "цвет",
    "icon_url": "ссылка на иконку",
    "description": "описание",
    "min_ios": "минимальная iOS",
    "hidden": "скрытие",
    "amount": "сумма",
    "method": "способ вывода",
    "card": "данные карты",
    "sbp": "данные для СБП",
    "crypto": "кошелёк",
    "saved_destination_id": "сохранённые реквизиты",
    "save": "сохранение реквизитов",
    "tx_ref": "номер операции (до 200 символов)",
}


async def read_json(request: web.Request, model: type[M], *, allow_empty: bool = False) -> M:
    raw = await request.read()
    if not raw.strip():
        if allow_empty:
            raw = b"{}"
        else:
            raise bad_request("Не хватает данных")
    try:
        data = json.loads(raw)
    except (ValueError, UnicodeDecodeError) as exc:
        raise bad_request("Не получилось прочитать запрос") from exc
    if not isinstance(data, dict):
        raise bad_request("Не получилось прочитать запрос")
    try:
        return model.model_validate(data)
    except ValidationError as exc:
        raise validation(_validation_message(exc)) from None


def _validation_message(exc: ValidationError) -> str:
    names: list[str] = []
    for err in exc.errors():
        loc = err.get("loc") or ()
        field_name = str(loc[0]) if loc else ""
        if err.get("type") == "extra_forbidden":
            label = f"лишнее поле {field_name}"
        elif field_name:
            label = FIELD_LABELS.get(field_name, field_name)
        else:
            label = str(err.get("msg", "данные"))
            if label.startswith("Value error, "):
                label = label[len("Value error, "):]
        if label not in names:
            names.append(label)
    return "Проверьте: " + ", ".join(names) if names else "Проверьте введённые данные"


def json_response(data: Any, status: int = 200) -> web.Response:
    return web.json_response(data, status=status, dumps=_dumps)


def _dumps(data: Any) -> str:
    return json.dumps(data, ensure_ascii=False, separators=(",", ":"))
