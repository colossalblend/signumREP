"""X-Idempotency-Key: повтор изменяющего запроса возвращает сохранённый ответ.

Ключ хранится 24 ч в разрезе (пользователь, метод+путь). Сохраняются только
успешные (2xx) JSON-ответы. Тот же ключ с другим телом → 409. Пока первый
запрос выполняется, повтор получает 409 idempotency_in_progress.
Обработчики с @no_idempotency (раскрытие данных Apple ID) не сохраняются,
чтобы секреты не попадали в таблицу.
Заголовок необязателен: без него запрос просто выполняется.
"""

from __future__ import annotations

import hashlib
import re
import sqlite3
from datetime import timedelta

from aiohttp import web

from .context import ctx, handler_attr
from .errors import ApiError, bad_request
from .security import Handler, is_api
from .timeutil import iso

KEY_RE = re.compile(r"^[A-Za-z0-9_-]{8,128}$")
METHODS = {"POST", "PATCH", "PUT", "DELETE"}


@web.middleware
async def idempotency_middleware(request: web.Request, handler: Handler) -> web.StreamResponse:
    key = request.headers.get("X-Idempotency-Key")
    user = request.get("sm_user")
    if (key is None or request.method not in METHODS or user is None or not is_api(request)
            or handler_attr(request, "sm_no_idempotency", False)):
        return await handler(request)
    if not KEY_RE.match(key):
        raise bad_request("Не получилось выполнить запрос. Попробуйте ещё раз")

    c = ctx(request)
    route = f"{request.method} {request.path}"
    body_hash = hashlib.sha256(await request.read()).hexdigest()
    ident = (user["id"], route, key)
    now = c.clock.now()
    cutoff = iso(now - timedelta(seconds=c.cfg.idempotency_ttl))

    def lookup(conn: sqlite3.Connection) -> sqlite3.Row | None:
        return conn.execute(
            "SELECT * FROM idempotency WHERE user_id = ? AND route = ? AND key = ? AND created_at > ?",
            (*ident, cutoff),
        ).fetchone()

    stored = await c.db.tx(lookup)
    if stored is not None:
        if stored["body_hash"] != body_hash:
            raise ApiError(409, "idempotency_mismatch", "Этот запрос уже был с другими данными. Повторите действие")
        return web.Response(text=stored["response"], status=stored["status"], content_type="application/json",
                            headers={"Idempotent-Replayed": "true"})
    if ident in c.inflight:
        raise ApiError(409, "idempotency_in_progress", "Уже выполняется, подождите")

    c.inflight.add(ident)
    try:
        response = await handler(request)
        if (isinstance(response, web.Response) and 200 <= response.status < 300
                and response.content_type == "application/json" and response.text is not None):
            text = response.text

            def save(conn: sqlite3.Connection) -> None:
                conn.execute(
                    "INSERT OR REPLACE INTO idempotency (user_id, route, key, body_hash, status, response, created_at)"
                    " VALUES (?, ?, ?, ?, ?, ?, ?)",
                    (*ident, body_hash, response.status, text, iso(c.clock.now())),
                )

            await c.db.tx(save)
        return response
    finally:
        c.inflight.discard(ident)
