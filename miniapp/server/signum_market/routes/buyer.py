"""Покупатель: заказы, раскрытие данных, 2FA, подтверждение и спор."""

from __future__ import annotations

import logging
import sqlite3
from datetime import timedelta
from typing import Any

from aiohttp import web

from .. import audit, repo
from ..config import Config
from ..context import Context, ctx, current_user, json_response, no_idempotency, path_id, rate_bucket, read_json
from ..crypto import DecryptError
from ..errors import ApiError, conflict, not_found, rate_limited, upstream
from ..schemas import CreateOrderBody, DisputeBody
from ..telegram_api import TelegramError
from ..timeutil import iso, parse

log = logging.getLogger(__name__)

routes = web.RouteTableDef()


def owned_order(conn: sqlite3.Connection, order_id: str, buyer_id: int) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM orders WHERE id = ? AND buyer_id = ?", (order_id, buyer_id)).fetchone()
    if row is None:
        raise not_found("Заказ не найден")
    return row


def require_access(order: sqlite3.Row, now_iso: str, action: str) -> None:
    if order["status"] == "pending_payment":
        raise conflict(f"{action}: заказ ещё не оплачен", "not_paid")
    if order["status"] not in ("paid", "delivered"):
        raise conflict(f"{action}: недоступно для заказа в этом статусе", "not_available")
    if not order["access_until"] or now_iso >= order["access_until"]:
        raise conflict(f"{action}: срок доступа к заказу истёк", "access_expired")


# ── создание заказа ─────────────────────────────────────────────────────────

def _create_order(conn: sqlite3.Connection, user: sqlite3.Row, offer_id: str, cfg: Config, now_dt: Any
                  ) -> tuple[sqlite3.Row, sqlite3.Row, sqlite3.Row, bool]:
    now = iso(now_dt)
    offer = conn.execute("SELECT * FROM offers WHERE id = ? AND deleted = 0", (offer_id,)).fetchone()
    if offer is None:
        raise not_found("Предложение не найдено")
    app = repo.get_app(conn, offer["app_id"])
    if app is None or app["hidden"]:
        raise not_found("Предложение не найдено")
    seller = repo.get_seller(conn, offer["seller_id"])
    seller_user = repo.get_user(conn, seller["user_id"])
    if seller["user_id"] == user["id"]:
        raise conflict("Нельзя купить собственное предложение", "own_offer")
    if seller["status"] != "approved" or seller_user is None or seller_user["banned"]:
        raise conflict("Продавец сейчас не принимает заказы", "seller_unavailable")
    if not offer["active"]:
        raise conflict("Предложение снято с продажи", "offer_inactive")

    existing = conn.execute(
        "SELECT * FROM orders WHERE buyer_id = ? AND offer_id = ? AND status = 'pending_payment' AND expires_at > ?"
        " ORDER BY created_at DESC LIMIT 1",
        (user["id"], offer_id, now),
    ).fetchone()
    if existing is not None:
        return existing, app, seller, True

    pending = conn.execute(
        "SELECT COUNT(*) FROM orders WHERE buyer_id = ? AND status = 'pending_payment'", (user["id"],)
    ).fetchone()[0]
    if pending >= cfg.max_pending_orders_per_buyer:
        raise conflict("Слишком много неоплаченных заказов. Оплатите или дождитесь их отмены", "too_many_pending")

    if repo.slots_left(offer, repo.used_slots(conn, [offer_id])) <= 0:
        raise conflict("Свободных слотов у этого предложения не осталось", "sold_out")

    order_id = repo.new_id("ord")
    expires = iso(now_dt + timedelta(seconds=cfg.order_payment_ttl))
    conn.execute(
        """
        INSERT INTO orders (id, buyer_id, offer_id, seller_id, app_id, price_stars, commission_percent, storefront,
                            status, created_at, expires_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending_payment', ?, ?, ?)
        """,
        (order_id, user["id"], offer_id, seller["id"], app["id"], offer["price_stars"], cfg.commission_percent,
         offer["storefront"], now, expires, now),
    )
    audit.record(conn, now_dt, user, "order.create", f"order:{order_id}",
                 f"offer:{offer_id}, {offer['price_stars']} XTR")
    return conn.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone(), app, seller, False


@routes.post("/orders")
@rate_bucket("orders")
async def create_order(request: web.Request) -> web.Response:
    c = ctx(request)
    user = current_user(request)
    body = await read_json(request, CreateOrderBody)
    order, app, seller, reused = await c.db.tx(_create_order, user, body.offer_id, c.cfg, c.clock.now())

    link = order["invoice_link"] if reused else None
    if not link:
        try:
            link = await c.telegram.create_invoice_link(
                order_id=order["id"],
                title=app["title"],
                description=(f"Установка «{app['title']}» с Apple ID продавца {seller['display_name']} "
                             f"(регион {order['storefront']}). Данные для входа и код 2FA — в мини-приложении."),
                label="Установка",
                amount=order["price_stars"],
            )
        except TelegramError as exc:
            log.warning("createInvoiceLink failed for %s: %s", order["id"], exc.description)

            def cancel(conn: sqlite3.Connection) -> None:
                conn.execute("UPDATE orders SET status = 'expired', updated_at = ? WHERE id = ? "
                             "AND status = 'pending_payment'", (iso(c.clock.now()), order["id"]))

            await c.db.tx(cancel)
            raise upstream("Не удалось создать счёт в Telegram, попробуйте ещё раз") from None

        def save(conn: sqlite3.Connection) -> sqlite3.Row:
            conn.execute("UPDATE orders SET invoice_link = ? WHERE id = ?", (link, order["id"]))
            return conn.execute("SELECT * FROM orders WHERE id = ?", (order["id"],)).fetchone()

        order = await c.db.tx(save)

    data = await c.db.tx(repo.order_json, order, c.cfg.twofa_max_per_order)
    return json_response({"order": data, "invoice_link": link})


# ── чтение ──────────────────────────────────────────────────────────────────

@routes.get("/orders")
async def list_orders(request: web.Request) -> web.Response:
    c = ctx(request)
    user = current_user(request)

    def load(conn: sqlite3.Connection) -> list[dict[str, Any]]:
        rows = conn.execute(
            "SELECT * FROM orders WHERE buyer_id = ? ORDER BY created_at DESC, id LIMIT 200", (user["id"],)
        ).fetchall()
        return repo.orders_json(conn, rows, c.cfg.twofa_max_per_order)

    return json_response({"items": await c.db.tx(load)})


@routes.get("/orders/{id}")
async def get_order(request: web.Request) -> web.Response:
    c = ctx(request)
    user = current_user(request)
    order_id = path_id(request)

    def load(conn: sqlite3.Connection) -> dict[str, Any]:
        return repo.order_json(conn, owned_order(conn, order_id, user["id"]), c.cfg.twofa_max_per_order)

    return json_response(await c.db.tx(load))


# ── раскрытие данных Apple ID ───────────────────────────────────────────────

def _reveal(conn: sqlite3.Connection, c: Context, user: sqlite3.Row, order_id: str) -> dict[str, Any]:
    now_dt = c.clock.now()
    now = iso(now_dt)
    order = owned_order(conn, order_id, user["id"])
    require_access(order, now, "Данные Apple ID")
    offer = conn.execute("SELECT id, credentials_enc FROM offers WHERE id = ?", (order["offer_id"],)).fetchone()
    if offer is None or offer["credentials_enc"] is None:
        raise conflict("Данные продавца недоступны, обратитесь в поддержку", "credentials_unavailable")
    try:
        apple_id, password = repo.decrypt_credentials(c.cipher, offer["id"], offer["credentials_enc"])
    except (DecryptError, ValueError, KeyError):
        log.error("credentials decrypt failed for offer %s", offer["id"])
        raise ApiError(500, "internal", "Не удалось расшифровать данные, обратитесь в поддержку") from None
    conn.execute(
        "UPDATE orders SET revealed = 1, revealed_at = COALESCE(revealed_at, ?), "
        "status = CASE WHEN status = 'paid' THEN 'delivered' ELSE status END, updated_at = ? WHERE id = ?",
        (now, now, order_id),
    )
    audit.record(conn, now_dt, user, "order.reveal", f"order:{order_id}")
    return {
        "order_id": order_id,
        "apple_id": apple_id,
        "password": password,
        "storefront": order["storefront"],
        "access_until": order["access_until"],
    }


@routes.post("/orders/{id}/reveal")
@rate_bucket("reveal")
@no_idempotency
async def reveal(request: web.Request) -> web.Response:
    c = ctx(request)
    user = current_user(request)
    order_id = path_id(request)
    return json_response(await c.db.tx(_reveal, c, user, order_id))


# ── 2FA ─────────────────────────────────────────────────────────────────────

def _request_2fa(conn: sqlite3.Connection, c: Context, user: sqlite3.Row, order_id: str
                 ) -> tuple[sqlite3.Row, int, str]:
    now_dt = c.clock.now()
    now = iso(now_dt)
    order = owned_order(conn, order_id, user["id"])
    require_access(order, now, "Код 2FA")
    rows = conn.execute(
        "SELECT * FROM twofa_requests WHERE order_id = ? ORDER BY created_at DESC, rowid DESC", (order_id,)
    ).fetchall()
    if len(rows) >= c.cfg.twofa_max_per_order:
        raise conflict(f"Лимит запросов кода исчерпан ({c.cfg.twofa_max_per_order} на заказ)", "twofa_limit")
    if rows:
        elapsed = (now_dt - parse(rows[0]["created_at"])).total_seconds()
        if elapsed < c.cfg.twofa_min_interval:
            raise rate_limited(c.cfg.twofa_min_interval - elapsed)
    conn.execute(
        "UPDATE twofa_requests SET status = 'expired', code_enc = NULL WHERE order_id = ? "
        "AND status IN ('waiting', 'answered')",
        (order_id,),
    )
    request_id = repo.new_id("tfa")
    conn.execute(
        "INSERT INTO twofa_requests (id, order_id, seller_id, status, created_at, expires_at) "
        "VALUES (?, ?, ?, 'waiting', ?, ?)",
        (request_id, order_id, order["seller_id"], now, iso(now_dt + timedelta(seconds=c.cfg.twofa_wait_ttl))),
    )
    audit.record(conn, now_dt, user, "twofa.request", f"order:{order_id}", f"twofa:{request_id}")
    seller = repo.get_seller(conn, order["seller_id"])
    app = repo.get_app(conn, order["app_id"])
    row = conn.execute("SELECT * FROM twofa_requests WHERE id = ?", (request_id,)).fetchone()
    return row, seller["user_id"], app["title"]


@routes.post("/orders/{id}/2fa")
@rate_bucket("twofa")
async def request_2fa(request: web.Request) -> web.Response:
    c = ctx(request)
    user = current_user(request)
    order_id = path_id(request)
    row, seller_user_id, app_title = await c.db.tx(_request_2fa, c, user, order_id)
    minutes = c.cfg.twofa_wait_ttl // 60
    c.spawn(c.telegram.notify(
        seller_user_id,
        f"Покупатель запросил код подтверждения Apple ID для «{app_title}».\n"
        f"Откройте панель продавца и введите 6-значный код в течение {minutes} минут.",
        "Открыть панель продавца",
    ))
    return json_response(repo.twofa_json(row, c.clock.now()))


@routes.get("/orders/{id}/2fa")
async def get_2fa(request: web.Request) -> web.Response:
    c = ctx(request)
    user = current_user(request)
    order_id = path_id(request)

    def load(conn: sqlite3.Connection) -> dict[str, Any] | None:
        owned_order(conn, order_id, user["id"])
        row = conn.execute(
            "SELECT * FROM twofa_requests WHERE order_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
            (order_id,),
        ).fetchone()
        if row is None:
            return None
        now = c.clock.now()
        code = None
        if row["status"] == "answered" and row["code_enc"] is not None and iso(now) < row["expires_at"]:
            try:
                code = c.cipher.decrypt(row["code_enc"], associated_data=row["id"])
            except DecryptError:
                log.error("2fa code decrypt failed for %s", row["id"])
        return repo.twofa_json(row, now, code=code)

    return json_response(await c.db.tx(load))


# ── подтверждение и спор ────────────────────────────────────────────────────

def _finish(conn: sqlite3.Connection, c: Context, user: sqlite3.Row, order_id: str, reason: str | None
            ) -> tuple[dict[str, Any], int, str]:
    now_dt = c.clock.now()
    now = iso(now_dt)
    order = owned_order(conn, order_id, user["id"])
    if order["status"] not in ("paid", "delivered"):
        if order["status"] == "pending_payment":
            raise conflict("Заказ ещё не оплачен", "not_paid")
        raise conflict("Действие недоступно для заказа в этом статусе", "invalid_status")
    if reason is None:
        conn.execute("UPDATE orders SET status = 'completed', completed_at = ?, updated_at = ? WHERE id = ?",
                     (now, now, order_id))
        audit.record(conn, now_dt, user, "order.confirm", f"order:{order_id}")
    else:
        conn.execute("UPDATE orders SET status = 'disputed', dispute_reason = ?, updated_at = ? WHERE id = ?",
                     (reason, now, order_id))
        # Причина хранится в заказе; в журнал — только факт спора.
        audit.record(conn, now_dt, user, "order.dispute", f"order:{order_id}")
    # Активные запросы 2FA закрываем.
    conn.execute("UPDATE twofa_requests SET status = 'expired', code_enc = NULL WHERE order_id = ? "
                 "AND status IN ('waiting', 'answered')", (order_id,))
    seller = repo.get_seller(conn, order["seller_id"])
    app = repo.get_app(conn, order["app_id"])
    updated = conn.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
    return repo.order_json(conn, updated, c.cfg.twofa_max_per_order), seller["user_id"], app["title"]


@routes.post("/orders/{id}/confirm")
async def confirm(request: web.Request) -> web.Response:
    c = ctx(request)
    user = current_user(request)
    data, seller_user_id, title = await c.db.tx(_finish, c, user, path_id(request), None)
    c.spawn(c.telegram.notify(seller_user_id, f"Покупатель подтвердил установку «{title}». Продажа завершена."))
    return json_response(data)


@routes.post("/orders/{id}/dispute")
async def dispute(request: web.Request) -> web.Response:
    c = ctx(request)
    user = current_user(request)
    order_id = path_id(request)
    body = await read_json(request, DisputeBody)
    data, seller_user_id, title = await c.db.tx(_finish, c, user, order_id, body.reason)
    c.spawn(c.telegram.notify(seller_user_id, f"Покупатель открыл спор по заказу «{title}». "
                                              "Администратор рассмотрит его и свяжется при необходимости."))
    for admin_id in c.cfg.admin_ids:
        c.spawn(c.telegram.notify(admin_id, f"Новый спор по заказу {order_id} («{title}»).", "Открыть админку"))
    return json_response(data)
