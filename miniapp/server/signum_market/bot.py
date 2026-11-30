"""Сообщения бота: приветствие, возврат после оплаты, «Проверить ещё раз»."""

from __future__ import annotations

import re
import sqlite3
from typing import Any

from .context import Context
from .payments import sync_yookassa
from .telegram_api import TelegramError

START_PARAM_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
CHECK_PREFIX = "chk:"

WELCOME = ("Signum Market — установка приложений из App Store через Apple ID проверенных продавцов.\n"
           "Выберите приложение, оплатите и установите его на свой iPhone.")


def order_path(order_id: str) -> str:
    return f"#/orders/{order_id}"


async def send_welcome(c: Context, chat_id: int) -> None:
    await c.telegram.notify(chat_id, WELCOME, rows=[[c.telegram.web_app_button("Открыть Маркет")]])


async def send_continue(c: Context, chat_id: int, order_id: str | None) -> None:
    if not order_id:
        return
    await c.telegram.notify(chat_id, "Оплата прошла. Продолжите установку.",
                            rows=[[c.telegram.web_app_button("Продолжить", order_path(order_id))]])


async def send_not_paid(c: Context, chat_id: int, order_id: str) -> None:
    await c.telegram.notify(
        chat_id, "Оплата ещё не пришла. Если вы уже заплатили, проверьте через минуту.",
        rows=[[c.telegram.web_app_button("Открыть заказ", order_path(order_id))],
              [{"text": "Проверить ещё раз", "callback_data": CHECK_PREFIX + order_id}]])


async def order_status_reply(c: Context, user_id: int, chat_id: int, order_id: str) -> None:
    """Ответ на /start <order_id> и на «Проверить ещё раз»."""
    if not START_PARAM_RE.match(order_id):
        await c.telegram.notify(chat_id, "Заказ не найден.")
        return

    def load(conn: sqlite3.Connection) -> sqlite3.Row | None:
        return conn.execute("SELECT * FROM orders WHERE id = ? AND buyer_id = ?", (order_id, user_id)).fetchone()

    order = await c.db.tx(load)
    if order is None:
        await c.telegram.notify(chat_id, "Заказ не найден.")
        return
    order = await sync_yookassa(c, order)
    status = order["status"]
    if status in ("paid", "delivered"):
        await send_continue(c, chat_id, order_id)
    elif status == "pending_payment":
        await send_not_paid(c, chat_id, order_id)
    elif status == "expired":
        await c.telegram.notify(chat_id, "Время на оплату вышло. Оформите заказ заново.",
                                rows=[[c.telegram.web_app_button("Открыть Маркет")]])
    elif status == "refunded":
        await c.telegram.notify(chat_id, "По этому заказу оформлен возврат.")
    else:
        await c.telegram.notify(chat_id, "Заказ уже закрыт.",
                                rows=[[c.telegram.web_app_button("Открыть заказ", order_path(order_id))]])


async def handle_message(c: Context, message: dict[str, Any]) -> None:
    text = message.get("text")
    chat = message.get("chat") or {}
    sender = message.get("from") or {}
    if not isinstance(text, str) or chat.get("type") != "private" or len(text) > 256:
        return
    chat_id, user_id = chat.get("id"), sender.get("id")
    if not isinstance(chat_id, int) or not isinstance(user_id, int) or chat_id != user_id:
        return
    command, _, param = text.strip().partition(" ")
    if command.split("@", 1)[0] != "/start":
        return
    param = param.strip()
    if not param:
        await send_welcome(c, chat_id)
        return
    await order_status_reply(c, user_id, chat_id, param)


async def handle_callback(c: Context, callback: dict[str, Any]) -> None:
    callback_id = str(callback.get("id", ""))[:128]
    data = callback.get("data")
    user_id = (callback.get("from") or {}).get("id")
    message = callback.get("message") or {}
    chat = message.get("chat") or {}
    chat_id = chat.get("id", user_id)
    if not callback_id:
        return
    try:
        await c.telegram.answer_callback_query(callback_id)
    except TelegramError:
        pass
    # Статус заказа отвечаем только в личный чат самого покупателя (не в группу, куда переслали кнопку).
    if not isinstance(data, str) or len(data) > 64 or not data.startswith(CHECK_PREFIX) \
            or not isinstance(user_id, int) or chat_id != user_id or chat.get("type", "private") != "private":
        return
    await order_status_reply(c, user_id, chat_id, data[len(CHECK_PREFIX):])
