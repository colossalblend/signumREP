"""Вебхуки: Telegram (бот, Stars) и ЮKassa."""

from __future__ import annotations

import hmac
import json
import logging
import re
from typing import Any

from aiohttp import web

from ..install_links import broker_config
from .. import bot, payments
from ..context import Context, ctx, json_response, no_idempotency, public
from ..errors import ApiError, bad_request, rate_limited, unauthorized
from ..security import client_ip
from ..yookassa import YooKassaError, ip_allowed

log = logging.getLogger(__name__)

routes = web.RouteTableDef()

PAYMENT_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


async def _read_object(request: web.Request) -> dict[str, Any]:
    try:
        data = json.loads(await request.read())
    except (ValueError, UnicodeDecodeError):
        raise bad_request("Не получилось прочитать запрос") from None
    if not isinstance(data, dict):
        raise bad_request("Не получилось прочитать запрос")
    return data


@routes.post("/tg/webhook")
@public
@no_idempotency
async def telegram_webhook(request: web.Request) -> web.Response:
    c = ctx(request)
    secret = request.headers.get("X-Telegram-Bot-Api-Secret-Token", "")
    expected = c.cfg.webhook_secret
    if not expected or not hmac.compare_digest(secret.encode(), expected.encode()):
        raise unauthorized("Нет доступа")
    update = await _read_object(request)

    if isinstance(update.get("pre_checkout_query"), dict):
        await handle_pre_checkout(c, update["pre_checkout_query"])
    elif isinstance(update.get("callback_query"), dict):
        await bot.handle_callback(c, update["callback_query"])
    elif isinstance(update.get("message"), dict):
        message = update["message"]
        if isinstance(message.get("successful_payment"), dict):
            await handle_successful_payment(c, message)
        else:
            await bot.handle_message(c, message)
    return json_response({"ok": True})


def _int(value: Any) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) else None


async def handle_pre_checkout(c: Context, query: dict[str, Any]) -> None:
    query_id = str(query.get("id", ""))[:128]
    payer = _int((query.get("from") or {}).get("id"))
    amount = _int(query.get("total_amount"))
    if not query_id:
        return
    try:
        broker_config()
    except ApiError:
        await c.telegram.answer_pre_checkout_query(query_id, ok=False, error_message="Установка временно недоступна")
        return
    if payer is None or amount is None:
        error: str | None = "Не получилось проверить заказ"
    else:
        error = await c.db.tx(payments.check_pre_checkout, str(query.get("invoice_payload", ""))[:128], payer,
                              amount, str(query.get("currency", "")), c.clock.now())
    await c.telegram.answer_pre_checkout_query(query_id, ok=error is None, error_message=error)


async def handle_successful_payment(c: Context, message: dict[str, Any]) -> None:
    sp = message["successful_payment"]
    payer = _int((message.get("from") or {}).get("id"))
    charge_id = str(sp.get("telegram_payment_charge_id", ""))[:256]
    amount = _int(sp.get("total_amount"))
    if payer is None or amount is None or not charge_id:
        log.warning("malformed successful_payment ignored")
        return
    outcome = await c.db.tx(
        payments.apply_payment, c.cfg, provider="stars", order_id=str(sp.get("invoice_payload", ""))[:128],
        payment_ref=charge_id, amount=amount, currency=str(sp.get("currency", "")), now=c.clock.now(),
        payer_id=payer,
        provider_charge_id=str(sp["provider_payment_charge_id"])[:256] if sp.get("provider_payment_charge_id")
        else None,
    )
    await payments.after_payment(c, outcome, "stars", charge_id, amount)


@routes.post("/pay/yookassa/webhook")
@public
@no_idempotency
async def yookassa_webhook(request: web.Request) -> web.Response:
    """Тело уведомления не используется как доказательство оплаты: платёж запрашивается у ЮKassa."""
    c = ctx(request)
    if c.cfg.payments != "yookassa":
        raise ApiError(404, "not_found", "Не найдено")
    ip = client_ip(request, c.cfg.proxy_networks)
    # Публичный маршрут не проходит общий лимит по IP — ограничиваем здесь (каждое уведомление
    # = запрос к API ЮKassa).
    retry = c.limiter.hit(f"yookassa:{ip}", c.cfg.rate_limits.ip)
    if retry is not None:
        raise rate_limited(retry)
    if c.cfg.yookassa_ip_check and not ip_allowed(ip):
        log.warning("yookassa webhook from unexpected address")
        raise ApiError(403, "forbidden", "Нет доступа")
    note = await _read_object(request)
    obj = note.get("object") if isinstance(note.get("object"), dict) else {}
    payment_id = str(obj.get("id", ""))
    if not PAYMENT_ID_RE.match(payment_id):
        raise bad_request("Не получилось прочитать запрос")
    if str(note.get("event", "")) != "payment.succeeded":
        return json_response({"ok": True})
    try:
        payment = await c.yookassa.get_payment(payment_id)
    except YooKassaError as exc:
        log.warning("yookassa fetch failed: %s", exc)
        # 5xx — ЮKassa повторит уведомление позже.
        raise ApiError(503, "unavailable", "Повторите позже") from None
    if payment.id != payment_id:
        return json_response({"ok": True})
    await payments.settle_yookassa(c, payment)
    return json_response({"ok": True})




@routes.post("/pay/rollypay/webhook")
@public
@no_idempotency
async def rollypay_webhook(request: web.Request) -> web.Response:
    from ..rollypay import callback
    return await callback(ctx(request), request)
