"""Маршруты разработки. Регистрируются ТОЛЬКО при MINIAPP_DEV=1 (иначе 404)."""

from __future__ import annotations

import sqlite3

from aiohttp import web

from .. import payments, repo
from ..context import ctx, current_user, json_response, path_id
from ..errors import conflict
from .buyer import owned_order

routes = web.RouteTableDef()


@routes.post("/dev/orders/{id}/mark-paid")
async def mark_paid(request: web.Request) -> web.Response:
    c = ctx(request)
    user = current_user(request)
    order_id = path_id(request)

    def run(conn: sqlite3.Connection) -> payments.PaymentOutcome:
        order = owned_order(conn, order_id, user["id"])
        if order["status"] != "pending_payment":
            raise conflict("Заказ не ждёт оплаты", "invalid_status")
        outcome = payments.apply_payment(
            conn, c.cfg, provider=order["payment_provider"], order_id=order_id,
            payment_ref=order["payment_id"] or f"dev_{order_id}", amount=order["price"],
            currency=order["currency"], now=c.clock.now(), actor=user,
            payer_id=user["id"] if order["payment_provider"] == "stars" else None,
        )
        if outcome.kind != "paid":
            raise conflict("Не получилось провести тестовую оплату", "invalid_status")
        return outcome

    outcome = await c.db.tx(run)
    await payments.after_payment(c, outcome, "dev", f"dev_{order_id}", None)

    def load(conn: sqlite3.Connection) -> dict:
        row = conn.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
        return repo.order_json(conn, row, c.cfg.twofa_max_per_order)

    return json_response(await c.db.tx(load))
