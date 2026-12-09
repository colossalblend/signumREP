"""Оплата: создание платежа (ЮKassa или Stars) и проведение подтверждённой оплаты.

Подтверждение принимается только из доверенных источников: ответ API ЮKassa на наш
собственный запрос платежа по id или апдейт Telegram successful_payment с секретом
вебхука. Редирект покупателя в бота оплатой не считается.
"""

from __future__ import annotations

import logging
import secrets
import sqlite3
from dataclasses import dataclass
from datetime import datetime, timedelta

from . import audit, repo
from .config import Config
from .context import Context
from .errors import upstream
from .telegram_api import TelegramError
from .timeutil import iso
from .yookassa import YooKassaError

log = logging.getLogger(__name__)

PROVIDER_CURRENCY = {"rollypay": "RUB", "yookassa": "RUB", "stars": "XTR"}


def check_pre_checkout(conn: sqlite3.Connection, payload: str, payer_id: int, amount: int, currency: str,
                       now: datetime) -> str | None:
    """None — можно принимать оплату звёздами; иначе текст отказа для покупателя."""
    order = conn.execute("SELECT * FROM orders WHERE id = ?", (payload,)).fetchone() if payload else None
    if order is None or order["buyer_id"] != payer_id or order["payment_provider"] != "stars":
        return "Заказ не найден. Оформите покупку заново."
    if order["status"] != "pending_payment" or iso(now) >= order["pay_until"]:
        return "Время на оплату вышло. Оформите покупку заново."
    if currency != "XTR" or amount != order["price"]:
        return "Сумма не совпадает с заказом. Оформите покупку заново."
    if not _seller_can_serve(conn, order["seller_id"]):
        return "Продавец сейчас недоступен. Выберите другого продавца."
    return None


@dataclass
class PaymentOutcome:
    kind: str                       # "paid" | "duplicate" | "orphan"
    order_id: str | None = None
    reason: str | None = None
    buyer_id: int | None = None
    seller_user_id: int | None = None
    app_title: str | None = None


def apply_payment(conn: sqlite3.Connection, cfg: Config, *, provider: str, order_id: str, payment_ref: str,
                  amount: int | None, currency: str, now: datetime, payer_id: int | None = None,
                  provider_charge_id: str | None = None, actor: sqlite3.Row | None = None) -> PaymentOutcome:
    """Провести оплату. Идемпотентно по ссылке на платёж (charge id Stars / id платежа ЮKassa)."""
    ref_column = "telegram_payment_charge_id" if provider == "stars" else "payment_id"
    done = conn.execute(f"SELECT id FROM orders WHERE {ref_column} = ? AND paid_at IS NOT NULL",
                        (payment_ref,)).fetchone()
    if done is not None:
        return PaymentOutcome("duplicate", order_id=done["id"])
    if conn.execute("SELECT 1 FROM orphan_payments WHERE provider = ? AND payment_ref = ?",
                    (provider, payment_ref)).fetchone():
        return PaymentOutcome("duplicate")

    order = conn.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone() if order_id else None
    reason = None
    if order is None:
        reason = "order_not_found"
    elif order["payment_provider"] != provider:
        reason = "wrong_provider"
    elif payer_id is not None and order["buyer_id"] != payer_id:
        reason = "wrong_payer"
    elif currency != PROVIDER_CURRENCY[provider] or amount != order["price"] or currency != order["currency"]:
        reason = "amount_mismatch"
    elif order["status"] not in ("pending_payment", "expired"):
        reason = "already_paid"
    elif not _seller_can_serve(conn, order["seller_id"]):
        # Продавца приостановили/заблокировали, пока покупатель платил: заказ не выполнить — возврат.
        reason = "seller_unavailable"

    ts = iso(now)
    if reason is None:
        try:
            conn.execute(
                f"UPDATE orders SET status = 'paid', paid_at = ?, access_until = ?, {ref_column} = ?, "
                f"provider_payment_charge_id = COALESCE(?, provider_payment_charge_id), updated_at = ? WHERE id = ?",
                (ts, iso(now + timedelta(seconds=cfg.access_window)), payment_ref, provider_charge_id, ts,
                 order["id"]),
            )
        except sqlite3.IntegrityError:
            # Оплата пришла после отмены, а аккаунт уже занят другим покупателем.
            reason = "account_busy"
    if reason is not None:
        conn.execute(
            "INSERT INTO orphan_payments (provider, payment_ref, user_id, order_id, amount, currency, reason, "
            "created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (provider, payment_ref, payer_id if payer_id is not None else (order["buyer_id"] if order else None),
             order["id"] if order else None, amount, currency[:8], reason, ts),
        )
        audit.record(conn, now, actor, "payment.orphan", f"order:{order['id']}" if order else "payment", reason)
        return PaymentOutcome("orphan", order_id=order["id"] if order else None, reason=reason,
                              buyer_id=order["buyer_id"] if order else payer_id)

    audit.record(conn, now, actor, "order.paid", f"order:{order['id']}", f"{amount} {currency}")
    seller = repo.get_seller(conn, order["seller_id"])
    app = repo.get_app(conn, order["app_id"])
    return PaymentOutcome("paid", order_id=order["id"], buyer_id=order["buyer_id"],
                          seller_user_id=seller["user_id"], app_title=app["title"])


def _seller_can_serve(conn: sqlite3.Connection, seller_id: str) -> bool:
    row = conn.execute("SELECT s.status, u.banned FROM sellers s JOIN users u ON u.id = s.user_id WHERE s.id = ?",
                       (seller_id,)).fetchone()
    return row is not None and row["status"] == "approved" and not row["banned"]


def mark_orphan_refunded(conn: sqlite3.Connection, provider: str, payment_ref: str) -> None:
    conn.execute("UPDATE orphan_payments SET refunded = 1 WHERE provider = ? AND payment_ref = ?",
                 (provider, payment_ref))


async def start_payment(c: Context, order: sqlite3.Row, app_title: str, seller_name: str) -> tuple[str, str]:
    """Создать платёж для заказа и сохранить ссылку. Возвращает (payment_kind, payment_url)."""
    try:
        if order["payment_provider"] == "rollypay":
            from .rollypay import checkout
            return await checkout(c, order)
        if order["payment_provider"] == "stars":
            url = await c.telegram.create_invoice_link(
                order_id=order["id"], title=app_title,
                description=f"Установка «{app_title}» с Apple ID продавца {seller_name}. "
                            f"Данные для входа и код — в Маркете.",
                label="Установка", amount=order["price"])
            payment_id = None
            kind = "stars_invoice"
        else:
            return_url = (f"https://t.me/{c.bot_username}?start={order['id']}" if c.bot_username
                          else c.cfg.public_url or "https://t.me")
            payment = await c.yookassa.create_payment(
                order_id=order["id"], amount=order["price"], return_url=return_url,
                description=f"Signum Market: установка «{app_title}», заказ {order['id']}",
                idempotence_key=f"{order['id']}-{secrets.token_hex(8)}")
            if not payment.confirmation_url:
                raise YooKassaError("no confirmation url")
            url, payment_id, kind = payment.confirmation_url, payment.id, "redirect"
    except (TelegramError, YooKassaError) as exc:
        log.warning("payment creation failed for %s: %s", order["id"], exc)
        raise upstream() from None

    def save(conn: sqlite3.Connection) -> None:
        conn.execute("UPDATE orders SET payment_url = ?, payment_id = COALESCE(?, payment_id), updated_at = ? "
                     "WHERE id = ?", (url, payment_id, iso(c.clock.now()), order["id"]))

    await c.db.tx(save)
    return kind, url


async def refund_orphan(c: Context, provider: str, payment_ref: str, user_id: int | None, amount: int | None) -> None:
    """Вернуть деньги за платёж, который нельзя провести."""
    try:
        if provider == "stars" and user_id is not None:
            await c.telegram.refund_star_payment(user_id, payment_ref)
        elif provider == "yookassa" and amount:
            await c.yookassa.refund(payment_id=payment_ref, amount=amount, idempotence_key=f"orphan-{payment_ref}")
        else:
            return
        await c.db.tx(mark_orphan_refunded, provider, payment_ref)
        if user_id is not None:
            c.spawn(c.telegram.notify(user_id, "Оплату не получилось привязать к заказу. Деньги вернутся."))
    except (TelegramError, YooKassaError) as exc:
        log.error("orphan refund failed: %s", exc)


async def sync_yookassa(c: Context, order: sqlite3.Row) -> sqlite3.Row:
    """Спросить ЮKassa о платеже заказа (для /start и «Проверить ещё раз»). Возвращает свежий заказ."""
    if order["payment_provider"] == "rollypay" and order["status"] in ("pending_payment", "expired"):
        from .rollypay import reconcile
        from .errors import ApiError
        try:
            await reconcile(c, order)
        except ApiError:
            return order
        return await c.db.tx(lambda db: db.execute("SELECT * FROM orders WHERE id=?", (order["id"],)).fetchone())
    if order["payment_provider"] != "yookassa" or order["status"] not in ("pending_payment", "expired") \
            or not order["payment_id"] or c.yookassa.is_stub:
        return order
    try:
        payment = await c.yookassa.get_payment(order["payment_id"])
    except YooKassaError as exc:
        log.warning("yookassa status check failed: %s", exc)
        return order
    if payment.status == "succeeded" and payment.order_id == order["id"]:
        await settle_yookassa(c, payment)

    def reload(conn: sqlite3.Connection) -> sqlite3.Row:
        return conn.execute("SELECT * FROM orders WHERE id = ?", (order["id"],)).fetchone()

    return await c.db.tx(reload)


async def settle_yookassa(c: Context, payment) -> PaymentOutcome | None:  # noqa: ANN001
    """Провести платёж ЮKassa, полученный от API ЮKassa (не из тела уведомления)."""
    if payment.status != "succeeded" or not payment.order_id:
        return None
    outcome = await c.db.tx(apply_payment, c.cfg, provider="yookassa", order_id=payment.order_id,
                            payment_ref=payment.id, amount=payment.amount, currency=payment.currency,
                            now=c.clock.now())
    await after_payment(c, outcome, "yookassa", payment.id, payment.amount)
    return outcome


async def after_payment(c: Context, outcome: PaymentOutcome, provider: str, payment_ref: str,
                        amount: int | None) -> None:
    from . import notifications

    if outcome.kind == "paid":
        # "paid" бывает только один раз на заказ: повтор того же платежа даёт "duplicate".
        if outcome.order_id is not None:
            notifications.order_event(c, outcome.order_id, "paid")
    elif outcome.kind == "orphan":
        if provider == "rollypay":
            log.error("RollyPay manual refund required for order %s", outcome.order_id)
            return
        log.warning("orphan payment (%s), refunding", outcome.reason)
        await refund_orphan(c, provider, payment_ref, outcome.buyer_id, amount)

