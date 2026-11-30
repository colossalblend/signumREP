"""Вебхук Telegram: pre_checkout_query, successful_payment, /start."""

from __future__ import annotations

import hmac
import json
import logging
from typing import Any

from aiohttp import web

from .. import payments
from ..context import Context, ctx, json_response, no_idempotency, public
from ..errors import bad_request, unauthorized
from ..telegram_api import TelegramError

log = logging.getLogger(__name__)

routes = web.RouteTableDef()


@routes.post("/tg/webhook")
@public
@no_idempotency
async def webhook(request: web.Request) -> web.Response:
    c = ctx(request)
    secret = request.headers.get("X-Telegram-Bot-Api-Secret-Token", "")
    expected = c.cfg.webhook_secret
    if not expected or not hmac.compare_digest(secret.encode(), expected.encode()):
        raise unauthorized("Неверный секрет вебхука")
    try:
        update = json.loads(await request.read())
    except (ValueError, UnicodeDecodeError):
        raise bad_request("Некорректный JSON") from None
    if not isinstance(update, dict):
        raise bad_request("Ожидается объект Update")

    if isinstance(update.get("pre_checkout_query"), dict):
        await handle_pre_checkout(c, update["pre_checkout_query"])
    elif isinstance(update.get("message"), dict):
        message = update["message"]
        if isinstance(message.get("successful_payment"), dict):
            await handle_successful_payment(c, message)
        elif isinstance(message.get("text"), str) and message["text"].startswith("/start"):
            await handle_start(c, message)
    return json_response({"ok": True})


def _int(value: Any) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) else None


async def handle_pre_checkout(c: Context, query: dict[str, Any]) -> None:
    query_id = str(query.get("id", ""))[:128]
    payer = _int((query.get("from") or {}).get("id"))
    amount = _int(query.get("total_amount"))
    currency = str(query.get("currency", ""))
    payload = str(query.get("invoice_payload", ""))[:128]
    if not query_id:
        return
    if payer is None or amount is None:
        error: str | None = "Некорректный платёж"
    else:
        error = await c.db.tx(payments.check_pre_checkout, payload, payer, amount, currency, c.clock.now())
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
        payments.apply_payment, c.cfg,
        payload=str(sp.get("invoice_payload", ""))[:128], payer_id=payer, amount=amount,
        currency=str(sp.get("currency", "")), charge_id=charge_id,
        provider_charge_id=(str(sp["provider_payment_charge_id"])[:256] if sp.get("provider_payment_charge_id")
                            else None),
        now=c.clock.now(),
    )
    if outcome.kind == "paid":
        c.spawn(c.telegram.notify(payer, "Оплата получена. Откройте заказ — данные Apple ID доступны 24 часа.",
                                  "Открыть заказ"))
        if outcome.seller_user_id:
            c.spawn(c.telegram.notify(outcome.seller_user_id, f"Новая продажа: «{outcome.app_title}». "
                                      "Будьте на связи — покупатель может запросить код 2FA.",
                                      "Открыть панель продавца"))
    elif outcome.kind == "orphan":
        log.warning("orphan payment (%s), refunding", outcome.reason)
        try:
            await c.telegram.refund_star_payment(payer, charge_id)
            await c.db.tx(payments.mark_orphan_refunded, charge_id)
            c.spawn(c.telegram.notify(payer, "Платёж не удалось сопоставить с заказом — звёзды возвращены."))
        except TelegramError as exc:
            log.error("orphan refund failed: %s", exc.description)


async def handle_start(c: Context, message: dict[str, Any]) -> None:
    chat_id = _int((message.get("chat") or {}).get("id"))
    if chat_id is None or (message.get("chat") or {}).get("type") != "private":
        return
    c.spawn(c.telegram.notify(chat_id, "Signum Market — установка приложений из App Store через Apple ID "
                                       "проверенных продавцов. Оплата звёздами Telegram.", "Открыть Маркет"))
