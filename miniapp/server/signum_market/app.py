"""Фабрика приложения aiohttp."""

from __future__ import annotations

import asyncio
import contextlib
import logging
from pathlib import Path
from typing import AsyncIterator

from aiohttp import web

from . import seed, tasks
from .config import Config
from .context import CTX, Context
from .crypto import Cipher
from .db import Database
from .idempotency import idempotency_middleware
from .ratelimit import SlidingWindowLimiter
from .routes import setup_routes
from .security import (HTML_CSP, MAX_BODY, auth_middleware, error_middleware, guard_middleware, is_api,
                       security_middleware)
from .ipatool import AccountDriver, create_driver
from .telegram_api import TelegramAPI, TelegramError
from .yookassa import YooKassa
from .timeutil import Clock

log = logging.getLogger(__name__)


def create_app(cfg: Config, *, telegram: TelegramAPI | None = None, clock: Clock | None = None,
               yookassa: YooKassa | None = None, driver: AccountDriver | None = None) -> web.Application:
    app = web.Application(
        client_max_size=MAX_BODY,
        middlewares=[security_middleware, error_middleware, guard_middleware, auth_middleware,
                     idempotency_middleware],
    )
    context = Context(
        cfg=cfg,
        db=Database(cfg.db_path),
        cipher=Cipher(cfg.data_key),
        clock=clock or Clock(),
        telegram=telegram or TelegramAPI(cfg.bot_token, cfg.public_url),
        limiter=SlidingWindowLimiter(),
        yookassa=yookassa or YooKassa(cfg.yookassa_shop_id, cfg.yookassa_secret_key),
        driver=driver or create_driver(cfg.ipatool_driver, cfg.ipatool_bin, cfg.ipatool_home),
        bot_username=cfg.bot_username,
    )
    app[CTX] = context
    setup_routes(app, cfg)
    app.router.add_route("GET", r"/{tail:(?!api(?:/|$)).*}", spa_handler)
    app.cleanup_ctx.append(_lifecycle)
    return app


async def _lifecycle(app: web.Application) -> AsyncIterator[None]:
    c = app[CTX]
    await c.db.open()
    now = c.clock.now()
    await c.db.tx(seed.seed_catalog, now)
    if c.cfg.seed_demo:
        await c.db.tx(seed.seed_demo, c.cipher, now, c.cfg.commission_percent, c.cfg.currency, c.cfg.payments)
        await c.db.tx(seed.seed_payouts, c.cipher, now, c.cfg.currency)
    if not c.bot_username:
        try:
            me = await c.telegram.get_me()
            c.bot_username = str((me or {}).get("username") or "")
        except TelegramError as exc:
            log.warning("getMe failed: %s", exc.description)
        if not c.bot_username and c.cfg.dev:
            c.bot_username = "signum_market_dev_bot"
    try:
        await c.telegram.set_my_commands([("start", "Открыть Signum Market")])
    except TelegramError as exc:
        log.warning("setMyCommands failed: %s", exc.description)
    if c.cfg.payments == "yookassa" and c.yookassa.is_stub:
        log.warning("ЮKassa без ключей магазина: ссылки на оплату — заглушки dev://pay/...")
    if c.cfg.dev:
        log.warning("MINIAPP_DEV=1: включены dev-маршруты%s",
                    "; BOT_TOKEN не задан — Telegram API в режиме заглушки" if c.telegram.is_stub else "")
    loop_task = asyncio.create_task(tasks.loop(c)) if c.cfg.run_background_tasks else None
    try:
        yield
    finally:
        if loop_task is not None:
            loop_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await loop_task
        await c.drain()
        await c.telegram.close()
        await c.yookassa.close()
        await c.db.close()


async def spa_handler(request: web.Request) -> web.StreamResponse:
    """Статика собранного web-приложения; неизвестные пути → index.html (SPA)."""
    if is_api(request):
        raise web.HTTPNotFound()
    root = Path(request.app[CTX].cfg.static_dir)
    tail = request.match_info.get("tail", "")
    parts = [p for p in tail.split("/") if p]
    if any(p.startswith(".") for p in parts):
        return web.Response(status=404, text="Not found")
    if parts:
        candidate = root.joinpath(*parts).resolve()
        if candidate.is_relative_to(root.resolve()) and candidate.is_file():
            return _file(candidate, immutable=parts[0] == "assets")
        if "." in parts[-1]:
            return web.Response(status=404, text="Not found")
    index = root / "index.html"
    if index.is_file():
        return _file(index, immutable=False)
    return web.Response(status=404, text="Веб-приложение не собрано: выполните сборку miniapp/web",
                        content_type="text/plain")


def _file(path: Path, immutable: bool) -> web.FileResponse:
    response = web.FileResponse(path)
    if path.suffix == ".html":
        response.headers["Content-Type"] = "text/html; charset=utf-8"
        response.headers["Content-Security-Policy"] = HTML_CSP
    response.headers["Cache-Control"] = "public, max-age=31536000, immutable" if immutable else "no-cache"
    return response
