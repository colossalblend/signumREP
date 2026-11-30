"""Фоновые задачи: истечение неоплаченных заказов и запросов 2FA, стирание кодов,
автозавершение заказов, очистка ключей идемпотентности."""

from __future__ import annotations

import asyncio
import logging
import sqlite3
from datetime import timedelta

from . import audit
from .context import Context
from .timeutil import iso

log = logging.getLogger(__name__)

INTERVAL = 15.0


def run_maintenance(conn: sqlite3.Connection, c: Context, closed: list[tuple[int, str]]) -> dict[str, int]:
    now_dt = c.clock.now()
    now = iso(now_dt)
    result: dict[str, int] = {}

    # 1. Неоплаченные заказы после pay_until → expired (аккаунт освобождается).
    result["orders_expired"] = conn.execute(
        "UPDATE orders SET status = 'expired', updated_at = ? WHERE status = 'pending_payment' AND pay_until <= ?",
        (now, now),
    ).rowcount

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
        "SELECT o.id, s.user_id, a.title FROM orders o JOIN sellers s ON s.id = o.seller_id "
        "JOIN apps a ON a.id = o.app_id WHERE o.status IN ('paid', 'delivered') "
        "AND o.access_until IS NOT NULL AND o.access_until <= ?", (now,),
    ).fetchall()
    for row in rows:
        conn.execute("UPDATE orders SET status = 'completed', completed_at = ?, updated_at = ? WHERE id = ?",
                     (now, now, row["id"]))
        audit.record(conn, now_dt, None, "order.autocomplete", f"order:{row['id']}")
        closed.append((row["user_id"], row["title"]))
    result["orders_autocompleted"] = len(rows)

    # 4. Ключи идемпотентности старше 24 ч, старые попытки входа.
    result["idempotency_purged"] = conn.execute(
        "DELETE FROM idempotency WHERE created_at <= ?",
        (iso(now_dt - timedelta(seconds=c.cfg.idempotency_ttl)),),
    ).rowcount
    conn.execute("DELETE FROM login_attempts WHERE at <= ?", (iso(now_dt - timedelta(hours=1)),))
    return result


async def run_once(c: Context) -> dict[str, int]:
    closed: list[tuple[int, str]] = []
    result = await c.db.tx(run_maintenance, c, closed)
    for user_id, title in closed:
        c.spawn(c.telegram.notify(user_id, f"Заказ закрыт: «{title}». Аккаунт снова свободен."))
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
