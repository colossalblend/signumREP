"""Платежи Telegram Stars: проверка pre_checkout_query и проведение successful_payment."""

from __future__ import annotations

import logging
import sqlite3
from dataclasses import dataclass
from datetime import datetime, timedelta

from . import audit, repo
from .config import Config
from .timeutil import iso

log = logging.getLogger(__name__)

CURRENCY = "XTR"


def check_pre_checkout(conn: sqlite3.Connection, payload: str, payer_id: int, amount: int, currency: str,
                       now: datetime) -> str | None:
    """None — можно принимать оплату; иначе текст отказа для покупателя."""
    order = conn.execute("SELECT * FROM orders WHERE id = ?", (payload,)).fetchone() if payload else None
    if order is None or order["buyer_id"] != payer_id:
        return "Заказ не найден. Оформите покупку заново в мини-приложении."
    if order["status"] != "pending_payment" or iso(now) >= order["expires_at"]:
        return "Заказ уже оплачен или отменён. Оформите покупку заново."
    if currency != CURRENCY or amount != order["price_stars"]:
        return "Сумма счёта не совпадает с заказом. Оформите покупку заново."
    seller = repo.get_seller(conn, order["seller_id"])
    if seller is None or seller["status"] != "approved":
        return "Продавец сейчас не принимает заказы."
    return None


@dataclass
class PaymentOutcome:
    kind: str                 # "paid" | "duplicate" | "orphan"
    order_id: str | None = None
    reason: str | None = None
    seller_user_id: int | None = None
    app_title: str | None = None


def apply_payment(conn: sqlite3.Connection, cfg: Config, *, payload: str, payer_id: int, amount: int,
                  currency: str, charge_id: str, provider_charge_id: str | None, now: datetime,
                  actor: sqlite3.Row | None = None) -> PaymentOutcome:
    """Идемпотентно по telegram_payment_charge_id."""
    dup = conn.execute("SELECT id FROM orders WHERE telegram_payment_charge_id = ?", (charge_id,)).fetchone()
    if dup is not None:
        return PaymentOutcome("duplicate", order_id=dup["id"])
    if conn.execute("SELECT 1 FROM orphan_payments WHERE telegram_payment_charge_id = ?", (charge_id,)).fetchone():
        return PaymentOutcome("duplicate")

    order = conn.execute("SELECT * FROM orders WHERE id = ?", (payload,)).fetchone() if payload else None
    reason = None
    if order is None:
        reason = "order_not_found"
    elif order["buyer_id"] != payer_id:
        reason = "wrong_payer"
    elif currency != CURRENCY or amount != order["price_stars"]:
        reason = "amount_mismatch"
    elif order["status"] not in ("pending_payment", "expired"):
        # Повторная оплата уже оплаченного заказа другим платежом.
        reason = "already_paid"
    if reason is not None:
        conn.execute(
            "INSERT INTO orphan_payments (telegram_payment_charge_id, user_id, payload, total_amount, currency, "
            "reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (charge_id, payer_id, payload[:128], amount, currency[:8], reason, iso(now)),
        )
        audit.record(conn, now, actor, "payment.orphan", f"user:{payer_id}", reason)
        return PaymentOutcome("orphan", order_id=order["id"] if order else None, reason=reason)

    ts = iso(now)
    if order["status"] == "expired":
        # Оплата пришла после автоотмены: деньги списаны — проводим заказ.
        log.warning("payment for expired order %s accepted", order["id"])
    conn.execute(
        "UPDATE orders SET status = 'paid', paid_at = ?, access_until = ?, telegram_payment_charge_id = ?, "
        "provider_payment_charge_id = ?, updated_at = ? WHERE id = ?",
        (ts, iso(now + timedelta(seconds=cfg.access_window)), charge_id, provider_charge_id, ts, order["id"]),
    )
    audit.record(conn, now, actor, "order.paid", f"order:{order['id']}", f"{amount} {currency}")
    seller = repo.get_seller(conn, order["seller_id"])
    app = repo.get_app(conn, order["app_id"])
    return PaymentOutcome("paid", order_id=order["id"], seller_user_id=seller["user_id"], app_title=app["title"])


def mark_orphan_refunded(conn: sqlite3.Connection, charge_id: str) -> None:
    conn.execute("UPDATE orphan_payments SET refunded = 1 WHERE telegram_payment_charge_id = ?", (charge_id,))
