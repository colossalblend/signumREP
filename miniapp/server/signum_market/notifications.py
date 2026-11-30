"""Уведомления бота о смене статусов заказов, выплат и заявок продавцов.

Каждое событие вызывается ровно там, где UPDATE/INSERT действительно изменил строку, поэтому
повторы (вебхук оплаты, фоновая задача, повтор по ключу идемпотентности) второго сообщения не дают.

Отправка — в фоне (Context.spawn): ошибки загрузки и Telegram пишутся в лог (только тип) и не
мешают основному действию.

Получатели: продавец — владелец аккаунта заказа; админы — все MINIAPP_ADMIN_IDS, кроме того,
кто сам выполнил действие. MINIAPP_ADMIN_NOTIFY: important (по умолчанию) — продажи, споры,
возвраты, все события выплат, заявки продавцов; all — ещё и всё остальное; off — ничего.

В тексты не попадают: данные входа, коды, реквизиты (номер карты, телефон, адрес, получатель),
Telegram-данные покупателя. Аккаунт — только маской (как apple_id_masked в API).
"""

from __future__ import annotations

import asyncio
import logging
import sqlite3
from dataclasses import dataclass, field
from typing import Any

from . import repo
from .context import Context
from .payouts import money_text
from .payout_validation import method_title
from .bot import PAYOUT_TAKE_PREFIX, SELLER_APPROVE_PREFIX, SELLER_REJECT_PREFIX

log = logging.getLogger(__name__)

IMPORTANT = "important"
ALL = "all"

# Один раз на заказ: напоминание покупателю за столько минут до истечения окна оплаты.
PAYMENT_REMINDER_MINUTES = 3

SELLER_ORDERS = "#/seller/orders"
SELLER_2FA = "#/seller/2fa"
SELLER_PAYOUTS = "#/seller/payouts"
SELLER_HOME = "#/seller"
ADMIN_ORDERS = "#/admin/orders"
ADMIN_PAYOUTS = "#/admin/payouts"
ADMIN_SELLERS = "#/admin"


@dataclass
class Message:
    chat_id: int
    text: str
    button: str | None = None
    path: str = ""
    continue_order: str | None = None   # «Оплата прошла. Продолжите установку» (bot.send_continue)
    extra_row: list[dict[str, Any]] | None = None   # доп. ряд callback-кнопок (например, для админов)


@dataclass
class Plan:
    """Что отправить: личные сообщения и строка для админов с уровнем важности."""
    direct: list[Message] = field(default_factory=list)
    admin_text: str | None = None
    admin_level: str = IMPORTANT
    admin_button: str | None = None
    admin_path: str = ""
    admin_extra_row: list[dict[str, Any]] | None = None   # доп. ряд кнопок в сообщении админам
    exclude: set[int] = field(default_factory=set)


# ── точки входа ─────────────────────────────────────────────────────────────

def order_event(c: Context, order_id: str, event: str, *, actor_id: int | None = None) -> None:
    _spawn(c, _order_plan, order_id, event, actor_id)


def payout_event(c: Context, payout_id: str, event: str, *, actor_id: int | None = None) -> None:
    _spawn(c, _payout_plan, payout_id, event, actor_id)


def seller_event(c: Context, seller_id: str, event: str, *, actor_id: int | None = None,
                 note: str | None = None) -> None:
    _spawn(c, _seller_plan, seller_id, event, actor_id, note)


def _spawn(c: Context, planner: Any, *args: Any) -> None:
    c.spawn(_run(c, planner, *args))


async def _run(c: Context, planner: Any, *args: Any) -> None:
    try:
        plan = await c.db.tx(planner, c, *args)
        if plan is not None:
            await _deliver(c, plan)
    except Exception as exc:  # noqa: BLE001 — уведомление не должно ломать основное действие
        log.warning("notification failed: %s", type(exc).__name__)


def admin_recipients(c: Context, level: str, exclude: set[int]) -> list[int]:
    mode = c.cfg.admin_notify
    if mode == "off" or (level == ALL and mode != ALL):
        return []
    return sorted(a for a in c.cfg.admin_ids if a not in exclude)


async def _deliver(c: Context, plan: Plan) -> None:
    messages = list(plan.direct)
    if plan.admin_text:
        # Админ, который сам продавец/покупатель этого заказа, получает только личное сообщение.
        exclude = plan.exclude | {m.chat_id for m in plan.direct}
        for admin_id in admin_recipients(c, plan.admin_level, exclude):
            messages.append(Message(admin_id, plan.admin_text, plan.admin_button, plan.admin_path,
                                     extra_row=plan.admin_extra_row))
    if not messages:
        return
    results = await asyncio.gather(*(_send(c, m) for m in messages), return_exceptions=True)
    for result in results:
        if isinstance(result, BaseException):
            log.warning("notification send failed: %s", type(result).__name__)


async def _send(c: Context, m: Message) -> None:
    if m.continue_order is not None:
        from . import bot

        await bot.send_continue(c, m.chat_id, m.continue_order)
        return
    rows = None
    if m.extra_row:
        # web_app_button может вернуть None без публичного https-адреса — notify() сам уберёт пустые.
        rows = [[c.telegram.web_app_button(m.button, m.path)] if m.button else [], m.extra_row]
    await c.telegram.notify(m.chat_id, m.text, m.button, m.path, rows=rows)


# ── заказы ──────────────────────────────────────────────────────────────────

def _order_plan(conn: sqlite3.Connection, c: Context, order_id: str, event: str,
                actor_id: int | None) -> Plan | None:
    row = conn.execute(
        "SELECT o.*, a.title AS app_title, s.user_id AS seller_user, s.display_name AS seller_name, "
        "acc.apple_id_masked AS account_masked FROM orders o JOIN apps a ON a.id = o.app_id "
        "JOIN sellers s ON s.id = o.seller_id LEFT JOIN apple_accounts acc ON acc.id = o.account_id "
        "WHERE o.id = ?", (order_id,)).fetchone()
    if row is None:
        return None
    app = f"«{row['app_title']}»"
    price = money_text(row["price"], row["currency"])
    net = money_text(repo.net_amount(row["price"], row["commission_percent"]), row["currency"])
    account = row["account_masked"] or "продавца"
    seller_name = row["seller_name"]
    seller, buyer = row["seller_user"], row["buyer_id"]
    plan = Plan(exclude={actor_id} if actor_id is not None else set(),
                admin_button="Открыть заказы", admin_path=ADMIN_ORDERS)
    to_seller = plan.direct.append

    def admin(text: str, level: str = IMPORTANT) -> None:
        plan.admin_text, plan.admin_level = text, level

    actor = _actor(conn, actor_id)
    if event == "created":
        minutes = max(1, c.cfg.order_payment_ttl // 60)
        to_seller(Message(seller, f"Новый заказ: {app}, {price}. Ждём оплату ({minutes} минут). "
                                  f"Аккаунт {account} скрыт из каталога.", "Открыть продажи", SELLER_ORDERS))
        admin(f"Новый заказ: {app}, {price}, продавец {seller_name}. Ждём оплату.", ALL)
    elif event == "paid":
        plan.direct.append(Message(buyer, "", continue_order=row["id"]))
        to_seller(Message(seller, f"Заказ оплачен: {app}, {price}. Покупатель может попросить код — "
                                  f"будьте на связи.", "Открыть продажи", SELLER_ORDERS))
        admin(f"Новая продажа: {app}, {price}, продавец {seller_name}.")
    elif event == "delivered":
        to_seller(Message(seller, f"Покупатель открыл данные для входа по {app}. "
                                  f"Будьте на связи — может понадобиться код.", "Открыть продажи", SELLER_ORDERS))
        admin(f"Покупатель открыл данные для входа: {app}, продавец {seller_name}.", ALL)
    elif event == "twofa_requested":
        minutes = max(1, c.cfg.twofa_wait_ttl // 60)
        to_seller(Message(seller, f"Покупатель просит код для {app}. Введите 6 цифр в кабинете "
                                  f"в течение {minutes} минут.", "Ввести код", SELLER_2FA))
    elif event == "code_sent":
        minutes = max(1, c.cfg.twofa_code_ttl // 60)
        plan.direct.append(Message(buyer, f"Продавец прислал код. Он виден в заказе {minutes} минут.",
                                   "Открыть заказ", f"#/orders/{row['id']}"))
    elif event == "payment_reminder":
        plan.direct.append(Message(
            buyer, f"Осталось {PAYMENT_REMINDER_MINUTES} минуты на оплату {app}, {price}. "
                   "Потом счёт закроется.", "Открыть заказ", f"#/orders/{row['id']}"))
    elif event in ("completed", "autocompleted"):
        why = "покупатель подтвердил установку" if event == "completed" else "24 часа прошли без жалобы"
        to_seller(Message(seller, f"Заказ закрыт: {app}, {why}. Аккаунт снова в каталоге. "
                                  f"+{net} к балансу.", "Открыть продажи", SELLER_ORDERS))
        admin(f"Заказ завершён: {app}, {price}, продавец {seller_name}.", ALL)
    elif event == "disputed":
        to_seller(Message(seller, f"Покупатель сообщил о проблеме с {app}. "
                                  "Администратор разберётся и напишет, если понадобится.",
                          "Открыть продажи", SELLER_ORDERS))
        admin(f"Спор по заказу: {app}, {price}, продавец {seller_name}. Нужно решение.")
    elif event == "refunded":
        plan.direct.append(Message(buyer, f"По вашему заказу {app} оформлен возврат. Деньги вернутся "
                                          "тем же способом, которым вы платили.", "Открыть заказ",
                                   f"#/orders/{row['id']}"))
        to_seller(Message(seller, f"Заказ закрыт: {app}, покупателю оформлен возврат. "
                                  "Аккаунт снова в каталоге.", "Открыть продажи", SELLER_ORDERS))
        admin(f"{actor} оформил возврат: {app}, {price}, продавец {seller_name}.")
    elif event == "resolved":
        plan.direct.append(Message(buyer, f"Спор по {app} закрыт: администратор проверил заказ, "
                                          "возврата не будет.", "Открыть заказ", f"#/orders/{row['id']}"))
        to_seller(Message(seller, f"Спор закрыт в вашу пользу: {app}. Аккаунт снова в каталоге. "
                                  f"+{net} к балансу.", "Открыть продажи", SELLER_ORDERS))
        admin(f"{actor} закрыл спор в пользу продавца: {app}, {price}, продавец {seller_name}.")
    elif event == "expired":
        to_seller(Message(seller, f"Заказ на {app} не оплачен — аккаунт {account} снова в каталоге.",
                          "Открыть продажи", SELLER_ORDERS))
        admin(f"Заказ не оплачен: {app}, продавец {seller_name}.", ALL)
    else:
        raise ValueError("unknown order event")
    return plan


# ── выплаты ──────────────────────────────────────────────────────────────────

def _payout_plan(conn: sqlite3.Connection, c: Context, payout_id: str, event: str,
                 actor_id: int | None) -> Plan | None:
    row = conn.execute(
        "SELECT p.*, s.user_id AS seller_user, s.display_name AS seller_name FROM payouts p "
        "JOIN sellers s ON s.id = p.seller_id WHERE p.id = ?", (payout_id,)).fetchone()
    if row is None:
        return None
    amount = money_text(row["amount"], row["currency"])
    method = method_title(row["method"], row["network"])
    seller, name = row["seller_user"], row["seller_name"]
    actor = _actor(conn, actor_id)
    plan = Plan(exclude={actor_id} if actor_id is not None else set(),
                admin_button="Открыть заявки", admin_path=ADMIN_PAYOUTS)

    def to_seller(text: str) -> None:
        plan.direct.append(Message(seller, text, "Открыть выплаты", SELLER_PAYOUTS))

    if event == "created":
        to_seller(f"Заявка на вывод {amount} ({method}) принята. Обычно обрабатываем в течение дня.")
        plan.admin_text = f"Новая заявка на вывод: {amount}, {method}."
        plan.admin_extra_row = [{"text": "Взять в работу", "callback_data": PAYOUT_TAKE_PREFIX + payout_id}]
    elif event == "cancelled":
        plan.admin_text = f"Продавец {name} отменил заявку на вывод {amount}."
    elif event == "processing":
        to_seller(f"Заявку на вывод {amount} взяли в работу.")
        plan.admin_text = f"{actor} взял заявку на вывод {amount} в работу, продавец {name}."
    elif event == "paid":
        ref = f" Номер операции: {row['tx_ref']}." if row["tx_ref"] else ""
        to_seller(f"Выплата отправлена: {amount}.{ref}")
        plan.admin_text = f"{actor} отправил выплату {amount}, {method}, продавец {name}."
    elif event == "rejected":
        to_seller(f"Заявка на вывод {amount} отклонена: {row['note']}. Сумма снова доступна для вывода.")
        plan.admin_text = f"{actor} отклонил заявку на вывод {amount}, продавец {name}."
    else:
        raise ValueError("unknown payout event")
    return plan


# ── заявки продавцов ─────────────────────────────────────────────────────────────────

SELLER_MESSAGES = {
    "approve": ("Заявка одобрена. Добавьте аккаунт Apple ID в кабинете продавца.", "одобрил продавца"),
    "reject": ("Ваша заявка продавца отклонена.", "отклонил заявку продавца"),
    "suspend": ("Кабинет продавца приостановлен администратором. Ваши аккаунты скрыты из каталога.",
                "приостановил продавца"),
    "restore": ("Кабинет продавца снова работает.", "восстановил продавца"),
}


def _seller_plan(conn: sqlite3.Connection, c: Context, seller_id: str, event: str, actor_id: int | None,
                 note: str | None) -> Plan | None:
    seller = repo.get_seller(conn, seller_id)
    if seller is None:
        return None
    name = seller["display_name"]
    plan = Plan(exclude={actor_id} if actor_id is not None else set(),
                admin_button="Открыть админку", admin_path=ADMIN_SELLERS)
    if event == "applied":
        plan.admin_text = f"Новая заявка продавца: {name}."
        plan.admin_extra_row = [
            {"text": "Одобрить", "callback_data": SELLER_APPROVE_PREFIX + seller_id},
            {"text": "Отклонить", "callback_data": SELLER_REJECT_PREFIX + seller_id},
        ]
        plan.exclude.add(seller["user_id"])
        return plan
    if event not in SELLER_MESSAGES:
        raise ValueError("unknown seller event")
    text, verb = SELLER_MESSAGES[event]
    if note:
        text += f"\nКомментарий: {note}"
    button, path = ("Открыть кабинет", SELLER_HOME) if event in ("approve", "restore") else ("Открыть Маркет", "")
    plan.direct.append(Message(seller["user_id"], text, button, path))
    plan.admin_text = f"{_actor(conn, actor_id)} {verb} {name}."
    return plan


def _actor(conn: sqlite3.Connection, actor_id: int | None) -> str:
    if actor_id is None:
        return "Администратор"
    user = repo.get_user(conn, actor_id)
    return f"Администратор {repo.actor_label(user)}" if user is not None else "Администратор"
