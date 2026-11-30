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

    def run(conn: sqlite3.Connection) -> dict:
        order = owned_order(conn, order_id, user["id"])
        if order["status"] != "pending_payment":
            raise conflict("Заказ не ожидает оплаты", "invalid_status")
        outcome = payments.apply_payment(
            conn, c.cfg, payload=order_id, payer_id=user["id"], amount=order["price_stars"],
            currency=payments.CURRENCY, charge_id=f"dev_{order_id}", provider_charge_id=None,
            now=c.clock.now(), actor=user,
        )
        if outcome.kind != "paid":
            raise conflict("Не удалось провести тестовую оплату", "invalid_status")
        row = conn.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
        return repo.order_json(conn, row, c.cfg.twofa_max_per_order)

    return json_response(await c.db.tx(run))
