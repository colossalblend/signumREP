"""Сообщения бота: приветствие, возврат после оплаты, «Проверить ещё раз»."""

from __future__ import annotations

import re
import sqlite3
from typing import Any

from . import repo
from .context import Context
from .errors import ApiError
from .payments import sync_yookassa
from .telegram_api import TelegramError

START_PARAM_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
CHECK_PREFIX = "chk:"
# Кнопки для админов под уведомлением о новой заявке продавца / выплаты (см. notifications.py).
SELLER_APPROVE_PREFIX = "sapp:"
SELLER_REJECT_PREFIX = "srej:"
PAYOUT_TAKE_PREFIX = "ptak:"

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


async def _admin_callback_action(c: Context, user_id: int, data: str) -> str:
    """Короткое действие админа по кнопке под уведомлением: одобрить/отклонить продавца,
    взять заявку на выплату в работу. Деньги (оплачено/отклонить выплату) кнопкой не трогаем —
    там нужен номер операции или причина, это остается в кабинете."""
    if user_id not in c.cfg.admin_ids:
        return "Нет доступа"

    def load_admin(conn: sqlite3.Connection) -> sqlite3.Row | None:
        return repo.get_user(conn, user_id)

    admin = await c.db.tx(load_admin)
    if admin is None:
        return "Сначала откройте Маркет"

    # Отложенный импорт: routes/webhook.py импортирует этот модуль, а тут нужны routes/admin.py
    # и routes/payouts.py — иначе цикл импортов при старте приложения.
    from .routes import admin as admin_routes
    from .routes import payouts as payouts_routes

    try:
        if data.startswith(SELLER_APPROVE_PREFIX):
            await admin_routes.apply_seller_action(c, admin, data[len(SELLER_APPROVE_PREFIX):], "approve", None)
            return "Продавец одобрен"
        if data.startswith(SELLER_REJECT_PREFIX):
            await admin_routes.apply_seller_action(c, admin, data[len(SELLER_REJECT_PREFIX):], "reject", None)
            return "Заявка отклонена"
        if data.startswith(PAYOUT_TAKE_PREFIX):
            await payouts_routes.apply_payout_take(c, admin, data[len(PAYOUT_TAKE_PREFIX):])
            return "Взято в работу"
    except ApiError as exc:
        return exc.message[:200]
    return "Не найдено"


async def handle_callback(c: Context, callback: dict[str, Any]) -> None:
    callback_id = str(callback.get("id", ""))[:128]
    data = callback.get("data")
    user_id = (callback.get("from") or {}).get("id")
    message = callback.get("message") or {}
    chat = message.get("chat") or {}
    chat_id = chat.get("id", user_id)
    if not callback_id:
        return
    # Кнопка нажата самим адресатом в личном чате (не в группе, куда переслали сообщение).
    valid = (isinstance(data, str) and len(data) <= 64 and isinstance(user_id, int)
             and chat_id == user_id and chat.get("type", "private") == "private")
    if valid and data.startswith((SELLER_APPROVE_PREFIX, SELLER_REJECT_PREFIX, PAYOUT_TAKE_PREFIX)):
        # Админские кнопки отвечают результатом действия, а не пустой «галочкой».
        text = await _admin_callback_action(c, user_id, data)
        try:
            await c.telegram.answer_callback_query(callback_id, text)
        except TelegramError:
            pass
        return
    try:
        await c.telegram.answer_callback_query(callback_id)
    except TelegramError:
        pass
    # Статус заказа отвечаем только в личный чат самого покупателя (не в группу, куда переслали кнопку).
    if not valid or not data.startswith(CHECK_PREFIX):
        return
    await order_status_reply(c, user_id, chat_id, data[len(CHECK_PREFIX):])
