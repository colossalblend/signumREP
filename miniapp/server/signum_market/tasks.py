"""Фоновые задачи: истечение неоплаченных заказов и запросов 2FA, стирание кодов,
автозавершение заказов, очистка ключей идемпотентности и данных удалённых предложений."""

from __future__ import annotations

import asyncio
import logging
import sqlite3
from datetime import timedelta

from . import audit, repo
from .context import Context
from .timeutil import iso

log = logging.getLogger(__name__)

INTERVAL = 15.0


def run_maintenance(conn: sqlite3.Connection, c: Context) -> dict[str, int]:
    now_dt = c.clock.now()
    now = iso(now_dt)
    result: dict[str, int] = {}

    # 1. Неоплаченные заказы старше 30 минут → expired (слот освобождается автоматически).
    result["orders_expired"] = conn.execute(
        "UPDATE orders SET status = 'expired', updated_at = ? WHERE status = 'pending_payment' AND expires_at <= ?",
        (now, now),
    ).rowcount

    # 2. Запросы 2FA: истёкшие → expired, коды стираются.
    result["twofa_expired"] = conn.execute(
        "UPDATE twofa_requests SET status = 'expired', code_enc = NULL "
        "WHERE status IN ('waiting', 'answered') AND expires_at <= ?",
        (now,),
    ).rowcount
    conn.execute("UPDATE twofa_requests SET code_enc = NULL WHERE status = 'expired' AND code_enc IS NOT NULL")

    # 3. Оплаченные заказы без подтверждения и спора: автозавершение через сутки после окна доступа.
    cutoff = iso(now_dt - timedelta(seconds=c.cfg.autocomplete_after))
    rows = conn.execute(
        "SELECT id FROM orders WHERE status IN ('paid', 'delivered') AND access_until IS NOT NULL "
        "AND access_until <= ?", (cutoff,),
    ).fetchall()
    for row in rows:
        conn.execute("UPDATE orders SET status = 'completed', completed_at = ?, updated_at = ? WHERE id = ?",
                     (now, now, row["id"]))
        audit.record(conn, now_dt, None, "order.autocomplete", f"order:{row['id']}")
    result["orders_autocompleted"] = len(rows)

    # 4. Ключи идемпотентности старше 24 ч.
    result["idempotency_purged"] = conn.execute(
        "DELETE FROM idempotency WHERE created_at <= ?",
        (iso(now_dt - timedelta(seconds=c.cfg.idempotency_ttl)),),
    ).rowcount

    # 5. Данные Apple ID удалённых предложений, по которым больше нет открытых заказов.
    open_statuses = ("pending_payment",) + repo.OPEN_PAID_STATUSES
    result["credentials_wiped"] = conn.execute(
        f"UPDATE offers SET credentials_enc = NULL WHERE deleted = 1 AND credentials_enc IS NOT NULL AND id NOT IN "
        f"(SELECT offer_id FROM orders WHERE status IN ({repo.placeholders(open_statuses)}))",
        open_statuses,
    ).rowcount
    return result


async def run_once(c: Context) -> dict[str, int]:
    result = await c.db.tx(run_maintenance, c)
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
