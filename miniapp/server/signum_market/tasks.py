"""Фоновые задачи: истечение неоплаченных заказов и запросов 2FA, стирание кодов,
автозавершение заказов, очистка ключей идемпотентности."""

from __future__ import annotations

import asyncio
import logging
import sqlite3
from datetime import timedelta

from . import audit, notifications
from .context import Context
from .timeutil import iso

log = logging.getLogger(__name__)

INTERVAL = 15.0


def run_maintenance(conn: sqlite3.Connection, c: Context, events: list[tuple[str, str]]) -> dict[str, int]:
    now_dt = c.clock.now()
    now = iso(now_dt)
    result: dict[str, int] = {}

    # 1. Неоплаченные заказы после pay_until → expired (аккаунт освобождается).
    expired = conn.execute(
        "UPDATE orders SET status = 'expired', updated_at = ? WHERE status = 'pending_payment' AND pay_until <= ? "
        "RETURNING id",
        (now, now),
    ).fetchall()
    events.extend((row["id"], "expired") for row in expired)
    result["orders_expired"] = len(expired)

    # 1b. Напоминание об оплате: один раз, когда до истечения остаётся ~PAYMENT_REMINDER_MINUTES.
    #     Окно шириной в один тик цикла (INTERVAL) — иначе напоминание уходило бы на каждом тике подряд.
    reminder_at = now_dt + timedelta(minutes=notifications.PAYMENT_REMINDER_MINUTES)
    reminder_window_start = iso(reminder_at - timedelta(seconds=INTERVAL))
    reminders = conn.execute(
        "SELECT id FROM orders WHERE status = 'pending_payment' AND pay_until <= ? AND pay_until > ?",
        (iso(reminder_at), reminder_window_start),
    ).fetchall()
    events.extend((row["id"], "payment_reminder") for row in reminders)
    result["payment_reminders_sent"] = len(reminders)

    # 2. Запросы 2FA: истёкшие → expired, коды стираются.
    result["twofa_expired"] = conn.execute(
        "UPDATE twofa_requests SET status = 'expired', code_enc = NULL "
        "WHERE status IN ('waiting', 'answered') AND expires_at <= ?",
        (now,),
    ).rowcount
    conn.execute("UPDATE twofa_requests SET code_enc = NULL WHERE status = 'expired' AND code_enc IS NOT NULL")
    # Коды закрытых заказов (автозавершение, возврат, спор) тоже стираются сразу.
    conn.execute(
        "UPDATE twofa_requests SET status = 'expired', code_enc = NULL WHERE status IN ('waiting', 'answered') "
        "AND order_id IN (SELECT id FROM orders WHERE status NOT IN ('paid', 'delivered'))")

    # 3. Оплаченные заказы без спора: по окончании access_until (24 ч) → completed.
    rows = conn.execute(
        "UPDATE orders SET status = 'completed', completed_at = ?, updated_at = ? "
        "WHERE status IN ('paid', 'delivered') AND access_until IS NOT NULL AND access_until <= ? RETURNING id",
        (now, now, now),
    ).fetchall()
    for row in rows:
        audit.record(conn, now_dt, None, "order.autocomplete", f"order:{row['id']}")
        events.append((row["id"], "autocompleted"))
    result["orders_autocompleted"] = len(rows)

    # 4. Ключи идемпотентности старше 24 ч, старые попытки входа.
    result["idempotency_purged"] = conn.execute(
        "DELETE FROM idempotency WHERE created_at <= ?",
        (iso(now_dt - timedelta(seconds=c.cfg.idempotency_ttl)),),
    ).rowcount
    conn.execute("DELETE FROM login_attempts WHERE at <= ?", (iso(now_dt - timedelta(hours=1)),))
    return result


async def run_once(c: Context) -> dict[str, int]:
    events: list[tuple[str, str]] = []
    result = await c.db.tx(run_maintenance, c, events)
    # expired/autocompleted — то, что реально перевёл UPDATE, повторный проход ничего не пришлёт.
    # payment_reminder — то, что попало в окно одного тика (см. комментарий в run_maintenance).
    for order_id, event in events:
        notifications.order_event(c, order_id, event)
    c.limiter.purge()
    if any(result.values()):
        log.info("maintenance: %s", result)
    return result


async def loop(c: Context, interval: float = INTERVAL) -> None:
    while True:
        try:
            await run_once(c)
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001
            log.exception("maintenance failed")
        await asyncio.sleep(interval)
