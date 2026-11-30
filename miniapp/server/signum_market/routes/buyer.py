"""Покупатель: заказы, раскрытие данных, 2FA, подтверждение и спор."""

from __future__ import annotations

import logging
import sqlite3
from datetime import timedelta
from typing import Any

from aiohttp import web

from .. import audit, notifications, repo
from ..context import Context, ctx, current_user, json_response, no_idempotency, path_id, rate_bucket, read_json
from ..crypto import DecryptError
from .. import payments
from ..errors import ApiError, conflict, not_found, rate_limited
from ..schemas import CreateOrderBody, DisputeBody
from ..yookassa import YooKassaError
from ..timeutil import iso, parse

log = logging.getLogger(__name__)

routes = web.RouteTableDef()


def owned_order(conn: sqlite3.Connection, order_id: str, buyer_id: int) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM orders WHERE id = ? AND buyer_id = ?", (order_id, buyer_id)).fetchone()
    if row is None:
        raise not_found("Заказ не найден")
    return row


def require_access(order: sqlite3.Row, now_iso: str) -> None:
    if order["status"] == "pending_payment":
        raise conflict("Заказ ещё не оплачен", "not_paid")
    if order["status"] not in ("paid", "delivered"):
        raise conflict("Для этого заказа уже недоступно", "not_available")
    if not order["access_until"] or now_iso >= order["access_until"]:
        raise conflict("Доступ к заказу закончился", "access_expired")


# ── создание заказа и оплата ────────────────────────────────────────────────

def _create_order(conn: sqlite3.Connection, c: Context, user: sqlite3.Row, body: CreateOrderBody,
                  expired: list[str]) -> tuple[sqlite3.Row, str, str, bool]:
    now_dt = c.clock.now()
    now = iso(now_dt)
    cfg = c.cfg
    offer = conn.execute(
        "SELECT aa.*, a.seller_id, a.storefront, a.deleted AS account_deleted FROM account_apps aa "
        "JOIN apple_accounts a ON a.id = aa.account_id WHERE aa.id = ?", (body.offer_id,)
    ).fetchone()
    if offer is None or offer["account_deleted"] or offer["app_id"] is None:
        raise not_found("Предложение не найдено")
    app = repo.get_app(conn, offer["app_id"])
    seller = repo.get_seller(conn, offer["seller_id"])
    if app is None or app["hidden"]:
        raise not_found("Предложение не найдено")
    if seller["user_id"] == user["id"]:
        raise conflict("Нельзя купить у самого себя", "own_offer")
    if repo.version_tuple(body.device.ios) < repo.version_tuple(app["min_ios"]):
        raise ApiError(422, "ios_too_old",
                       f"Для «{app['title']}» нужна iOS {app['min_ios']} или новее. Обновите iPhone или выберите другой.")

    # Просроченная неоплата освобождает аккаунт сразу, не дожидаясь фоновой задачи.
    expired.extend(r["id"] for r in conn.execute(
        "UPDATE orders SET status = 'expired', updated_at = ? WHERE account_id = ? "
        "AND status = 'pending_payment' AND pay_until <= ? RETURNING id", (now, offer["account_id"], now)))
    lock = conn.execute(
        f"SELECT * FROM orders WHERE account_id = ? AND status IN ({repo.placeholders(repo.LOCK_STATUSES)})",
        (offer["account_id"], *repo.LOCK_STATUSES),
    ).fetchone()
    if lock is not None:
        if (lock["buyer_id"] == user["id"] and lock["offer_id"] == body.offer_id
                and lock["status"] == "pending_payment" and lock["pay_until"] > now):
            return lock, app["title"], seller["display_name"], True
        raise conflict("Аккаунт сейчас занят — освободится после текущего заказа. Выберите другого продавца.",
                       "account_busy")
    if not repo.available_offers(conn, offer_id=body.offer_id):
        raise conflict("Это предложение сейчас недоступно", "offer_unavailable")

    pending = conn.execute("SELECT COUNT(*) FROM orders WHERE buyer_id = ? AND status = 'pending_payment'",
                           (user["id"],)).fetchone()[0]
    if pending >= cfg.max_pending_orders_per_buyer:
        raise conflict("Сначала оплатите или отмените неоплаченные заказы", "too_many_pending")

    order_id = repo.new_id("ord")
    try:
        conn.execute(
            """
            INSERT INTO orders (id, buyer_id, offer_id, account_id, seller_id, app_id, price, currency,
                                commission_percent, storefront, device_model, device_ios, status, payment_provider,
                                created_at, pay_until, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_payment', ?, ?, ?, ?)
            """,
            (order_id, user["id"], body.offer_id, offer["account_id"], seller["id"], app["id"], offer["price"],
             cfg.currency, cfg.commission_percent, offer["storefront"], body.device.model, body.device.ios,
             cfg.payments, now, iso(now_dt + timedelta(seconds=cfg.order_payment_ttl)), now),
        )
    except sqlite3.IntegrityError:
        # Уникальный индекс orders_account_lock: аккаунт занят параллельным заказом.
        raise conflict("Аккаунт сейчас занят — освободится после текущего заказа. Выберите другого продавца.",
                       "account_busy") from None
    audit.record(conn, now_dt, user, "order.create", f"order:{order_id}",
                 f"account:{offer['account_id']}, {offer['price']} {cfg.currency}")
    order = conn.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
    return order, app["title"], seller["display_name"], False


async def _payment_response(c: Context, order: sqlite3.Row, app_title: str, seller_name: str,
                            reuse: bool) -> dict[str, Any]:
    kind = "stars_invoice" if order["payment_provider"] == "stars" else "redirect"
    url = order["payment_url"] if reuse else None
    if not url:
        try:
            kind, url = await payments.start_payment(c, order, app_title, seller_name)
        except ApiError:
            if not reuse:
                def cancel(conn: sqlite3.Connection) -> None:
                    conn.execute("UPDATE orders SET status = 'expired', updated_at = ? WHERE id = ? "
                                 "AND status = 'pending_payment'", (iso(c.clock.now()), order["id"]))

                await c.db.tx(cancel)
            raise

    def load(conn: sqlite3.Connection) -> dict[str, Any]:
        row = conn.execute("SELECT * FROM orders WHERE id = ?", (order["id"],)).fetchone()
        return repo.order_json(conn, row, c.cfg.twofa_max_per_order)

    return {"order": await c.db.tx(load), "payment_kind": kind, "payment_url": url}


@routes.post("/orders")
@rate_bucket("orders")
async def create_order(request: web.Request) -> web.Response:
    c = ctx(request)
    user = current_user(request)
    body = await read_json(request, CreateOrderBody)

    def save_device(conn: sqlite3.Connection) -> None:
        # Устройство запоминаем, даже если заказ не получится.
        conn.execute("UPDATE users SET device_model = ?, device_ios = ? WHERE id = ?",
                     (body.device.model, body.device.ios, user["id"]))

    await c.db.tx(save_device)
    expired: list[str] = []
    order, title, seller_name, reused = await c.db.tx(_create_order, c, user, body, expired)
    # Только после фиксации транзакции: при ошибке UPDATE откатывается.
    for stale_id in expired:
        notifications.order_event(c, stale_id, "expired")
    data = await _payment_response(c, order, title, seller_name, reused)
    if not reused:
        # Если ссылку на оплату создать не удалось, заказ уже отменён и продавцу ничего не пишем.
        notifications.order_event(c, order["id"], "created")
    return json_response(data)


@routes.post("/orders/{id}/pay")
@rate_bucket("orders")
async def pay_order(request: web.Request) -> web.Response:
    """Ссылка на оплату ещё раз. Если прежний платёж ЮKassa отменён — создаётся новый."""
    c = ctx(request)
    user = current_user(request)
    order_id = path_id(request)

    def load(conn: sqlite3.Connection) -> tuple[sqlite3.Row, str, str]:
        order = owned_order(conn, order_id, user["id"])
        if order["status"] != "pending_payment" or iso(c.clock.now()) >= order["pay_until"]:
            raise conflict("Заказ уже не ждёт оплаты", "invalid_status")
        if not payments._seller_can_serve(conn, order["seller_id"]):
            raise conflict("Продавец сейчас недоступен. Выберите другого продавца.", "offer_unavailable")
        app = repo.get_app(conn, order["app_id"])
        seller = repo.get_seller(conn, order["seller_id"])
        return order, app["title"], seller["display_name"]

    order, title, seller_name = await c.db.tx(load)
    reuse = bool(order["payment_url"])
    if reuse and order["payment_provider"] == "yookassa" and order["payment_id"] and not c.yookassa.is_stub:
        try:
            payment = await c.yookassa.get_payment(order["payment_id"])
            if payment.status == "succeeded":
                await payments.settle_yookassa(c, payment)
            elif payment.status == "canceled":
                reuse = False
        except YooKassaError:
            pass
    return json_response(await _payment_response(c, order, title, seller_name, reuse))


@routes.post("/orders/{id}/cancel")
async def cancel_order(request: web.Request) -> web.Response:
    c = ctx(request)
    user = current_user(request)
    order_id = path_id(request)

    def run(conn: sqlite3.Connection) -> dict[str, Any]:
        now_dt = c.clock.now()
        order = owned_order(conn, order_id, user["id"])
        if order["status"] != "pending_payment":
            raise conflict("Отменить можно только неоплаченный заказ", "invalid_status")
        conn.execute("UPDATE orders SET status = 'expired', updated_at = ? WHERE id = ?", (iso(now_dt), order_id))
        audit.record(conn, now_dt, user, "order.cancel", f"order:{order_id}")
        row = conn.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
        return repo.order_json(conn, row, c.cfg.twofa_max_per_order)

    data = await c.db.tx(run)
    notifications.order_event(c, order_id, "expired")
    return json_response(data)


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

def _reveal(conn: sqlite3.Connection, c: Context, user: sqlite3.Row, order_id: str
            ) -> tuple[dict[str, Any], bool]:
    now_dt = c.clock.now()
    now = iso(now_dt)
    order = owned_order(conn, order_id, user["id"])
    require_access(order, now)
    account = conn.execute("SELECT id, credentials_enc FROM apple_accounts WHERE id = ?",
                           (order["account_id"],)).fetchone()
    if account is None or account["credentials_enc"] is None:
        raise conflict("Данные продавца недоступны. Напишите в поддержку", "credentials_unavailable")
    try:
        apple_id, password = repo.decrypt_credentials(c.cipher, account["id"], account["credentials_enc"])
    except (DecryptError, ValueError, KeyError):
        log.error("credentials decrypt failed for account %s", account["id"])
        raise ApiError(500, "internal", "Не получилось показать данные. Напишите в поддержку") from None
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
    }, order["status"] == "paid"


@routes.post("/orders/{id}/reveal")
@rate_bucket("reveal")
@no_idempotency
async def reveal(request: web.Request) -> web.Response:
    c = ctx(request)
    user = current_user(request)
    order_id = path_id(request)
    data, first = await c.db.tx(_reveal, c, user, order_id)
    if first:  # paid → delivered: только при первом раскрытии
        notifications.order_event(c, order_id, "delivered")
    return json_response(data)


# ── 2FA ─────────────────────────────────────────────────────────────────────

def _request_2fa(conn: sqlite3.Connection, c: Context, user: sqlite3.Row, order_id: str
                 ) -> tuple[sqlite3.Row, int, str]:
    now_dt = c.clock.now()
    now = iso(now_dt)
    order = owned_order(conn, order_id, user["id"])
    require_access(order, now)
    rows = conn.execute(
        "SELECT * FROM twofa_requests WHERE order_id = ? ORDER BY created_at DESC, rowid DESC", (order_id,)
    ).fetchall()
    if len(rows) >= c.cfg.twofa_max_per_order:
        raise conflict(f"Код можно запросить не больше {c.cfg.twofa_max_per_order} раз за заказ", "twofa_limit")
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
    row, _seller_user_id, _app_title = await c.db.tx(_request_2fa, c, user, order_id)
    notifications.order_event(c, order_id, "twofa_requested")
    return json_response(repo.twofa_json(row, c.clock.now()))


@routes.get("/orders/{id}/2fa")
async def get_2fa(request: web.Request) -> web.Response:
    c = ctx(request)
    user = current_user(request)
    order_id = path_id(request)

    def load(conn: sqlite3.Connection) -> dict[str, Any] | None:
        order = owned_order(conn, order_id, user["id"])
        row = conn.execute(
            "SELECT * FROM twofa_requests WHERE order_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
            (order_id,),
        ).fetchone()
        if row is None:
            return None
        now = c.clock.now()
        code = None
        open_order = (order["status"] in ("paid", "delivered") and order["access_until"]
                      and iso(now) < order["access_until"])
        if open_order and row["status"] == "answered" and row["code_enc"] is not None \
                and iso(now) < row["expires_at"]:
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
        raise conflict("Заказ уже закрыт", "invalid_status")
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
    order_id = path_id(request)
    data, _seller_user_id, _title = await c.db.tx(_finish, c, user, order_id, None)
    notifications.order_event(c, order_id, "completed")
    return json_response(data)


@routes.post("/orders/{id}/dispute")
async def dispute(request: web.Request) -> web.Response:
    c = ctx(request)
    user = current_user(request)
    order_id = path_id(request)
    body = await read_json(request, DisputeBody)
    data, _seller_user_id, _title = await c.db.tx(_finish, c, user, order_id, body.reason)
    notifications.order_event(c, order_id, "disputed")
    return json_response(data)
