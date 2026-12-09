"""Администратор: статистика, продавцы, каталог, заказы, пользователи, журнал."""

from __future__ import annotations

import logging
import sqlite3
from datetime import timedelta
from typing import Any

from aiohttp import web

from .. import audit, notifications, repo
from ..context import Context, ctx, json_response, path_id, path_int, read_json, require_admin
from ..errors import ApiError, conflict, not_found, validation
from ..schemas import CreateAppBody, NoteBody, PatchAppBody
from ..telegram_api import TelegramError
from ..yookassa import YooKassaError
from ..timeutil import day_start, days_between, iso, parse

log = logging.getLogger(__name__)

routes = web.RouteTableDef()

SELLER_STATUSES = ("pending", "approved", "suspended", "rejected")
ORDER_STATUSES = ("pending_payment", "paid", "delivered", "completed", "disputed", "refunded", "expired")


# ── статистика ──────────────────────────────────────────────────────────────

@routes.get("/admin/stats")
async def stats(request: web.Request) -> web.Response:
    require_admin(request)
    c = ctx(request)

    def load(conn: sqlite3.Connection) -> dict[str, Any]:
        now = c.clock.now()
        today = day_start(now)
        start = today - timedelta(days=6)
        paid = repo.PAID_STATUSES
        ph = repo.placeholders(paid)
        revenue_7d = [0] * 7
        for row in conn.execute(f"SELECT paid_at, price FROM orders WHERE paid_at >= ? AND status IN ({ph})",
                                (iso(start), *paid)):
            index = days_between(start, parse(row["paid_at"]))
            if 0 <= index < 7:
                revenue_7d[index] += row["price"]
        open_payouts = conn.execute(
            "SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS total FROM payouts "
            "WHERE status IN ('pending', 'processing')").fetchone()
        return {
            "currency": c.cfg.currency,
            "users": conn.execute("SELECT COUNT(*) FROM users").fetchone()[0],
            "sellers": conn.execute("SELECT COUNT(*) FROM sellers WHERE status = 'approved'").fetchone()[0],
            "sellers_pending": conn.execute("SELECT COUNT(*) FROM sellers WHERE status = 'pending'").fetchone()[0],
            "accounts": conn.execute("SELECT COUNT(*) FROM apple_accounts WHERE deleted = 0").fetchone()[0],
            "accounts_busy": len(repo.account_locks(conn)),
            "orders_total": conn.execute("SELECT COUNT(*) FROM orders WHERE paid_at IS NOT NULL").fetchone()[0],
            "orders_today": conn.execute(
                "SELECT COUNT(*) FROM orders WHERE paid_at >= ?", (iso(today),)).fetchone()[0],
            "disputes_open": conn.execute("SELECT COUNT(*) FROM orders WHERE status = 'disputed'").fetchone()[0],
            "revenue": conn.execute(
                f"SELECT COALESCE(SUM(price), 0) FROM orders WHERE status IN ({ph})", paid).fetchone()[0],
            "revenue_7d": revenue_7d,
            "payouts_pending": open_payouts["n"],
            "payouts_pending_sum": open_payouts["total"],
        }

    return json_response(await c.db.tx(load))


# ── продавцы ────────────────────────────────────────────────────────────────

def admin_sellers_json(conn: sqlite3.Connection, rows: list[sqlite3.Row]) -> list[dict[str, Any]]:
    if not rows:
        return []
    ids = [r["id"] for r in rows]
    stats = repo.seller_stats(conn, ids)
    accounts = {r["seller_id"]: r["n"] for r in conn.execute(
        f"SELECT seller_id, COUNT(*) AS n FROM apple_accounts WHERE deleted = 0 "
        f"AND seller_id IN ({repo.placeholders(ids)}) GROUP BY seller_id", ids)}
    out = []
    for r in rows:
        public = repo.seller_public(r, stats)
        item: dict[str, Any] = {
            "id": r["id"],
            "user": repo.user_json(repo.get_user(conn, r["user_id"])),
            "status": r["status"],
            "display_name": r["display_name"],
            "about": r["about"],
            "contact": r["contact"],
            "rating": public["rating"],
            "sales": public["sales"],
            "accounts": accounts.get(r["id"], 0),
            "submitted_at": r["submitted_at"],
        }
        if r["note"]:
            item["note"] = r["note"]
        out.append(item)
    return out


@routes.get("/admin/sellers")
async def list_sellers(request: web.Request) -> web.Response:
    require_admin(request)
    c = ctx(request)
    status = request.query.get("status", "").strip()
    if status and status not in SELLER_STATUSES:
        raise validation("Неизвестный статус продавца")

    def load(conn: sqlite3.Connection) -> list[dict[str, Any]]:
        if status:
            rows = conn.execute("SELECT * FROM sellers WHERE status = ? ORDER BY submitted_at DESC", (status,))
        else:
            rows = conn.execute("SELECT * FROM sellers ORDER BY submitted_at DESC")
        return admin_sellers_json(conn, rows.fetchall())

    return json_response({"items": await c.db.tx(load)})


SELLER_TRANSITIONS = {
    "approve": (("pending", "rejected"), "approved", "Заявка одобрена. Добавьте аккаунт Apple ID в кабинете продавца."),
    "reject": (("pending",), "rejected", "Ваша заявка продавца отклонена."),
    "suspend": (("approved",), "suspended", "Кабинет продавца приостановлен администратором."),
    "restore": (("suspended",), "approved", "Кабинет продавца снова работает."),
}


async def apply_seller_action(c: Context, admin: sqlite3.Row, seller_id: str, action: str,
                              note: str | None) -> dict[str, Any]:
    """Общая логика approve/reject/suspend/restore — для HTTP-ручки и для кнопок админа в боте."""
    if action not in SELLER_TRANSITIONS:
        raise not_found()
    allowed_from, target, _message = SELLER_TRANSITIONS[action]

    def run(conn: sqlite3.Connection) -> dict[str, Any]:
        now_dt = c.clock.now()
        now = iso(now_dt)
        seller = repo.get_seller(conn, seller_id)
        if seller is None:
            raise not_found("Продавец не найден")
        if seller["status"] not in allowed_from:
            raise conflict("Для этого статуса так нельзя", "invalid_transition")
        conn.execute(
            "UPDATE sellers SET status = ?, note = ?, updated_at = ?, "
            "approved_at = CASE WHEN ? = 'approved' THEN COALESCE(approved_at, ?) ELSE approved_at END WHERE id = ?",
            (target, note or None, now, target, now, seller_id),
        )
        audit.record(conn, now_dt, admin, f"seller.{action}", f"seller:{seller_id}", note or None)
        return admin_sellers_json(conn, [repo.get_seller(conn, seller_id)])[0]

    data = await c.db.tx(run)
    notifications.seller_event(c, seller_id, action, actor_id=admin["id"], note=note or None)
    return data


@routes.post("/admin/sellers/{id}/{action}")
async def seller_action(request: web.Request) -> web.Response:
    admin = require_admin(request)
    c = ctx(request)
    seller_id = path_id(request)
    action = request.match_info["action"]
    if action not in SELLER_TRANSITIONS:
        raise not_found()
    body = await read_json(request, NoteBody, allow_empty=True)
    data = await apply_seller_action(c, admin, seller_id, action, body.note)
    return json_response(data)


# ── каталог ─────────────────────────────────────────────────────────────────

@routes.get("/admin/apps")
async def list_apps(request: web.Request) -> web.Response:
    require_admin(request)
    c = ctx(request)
    return json_response({"items": await c.db.tx(repo.catalog_items, True)})


def _catalog_item(conn: sqlite3.Connection, app_id: str) -> dict[str, Any]:
    return next(i for i in repo.catalog_items(conn, True) if i["id"] == app_id)


@routes.post("/admin/apps")
async def create_app_entry(request: web.Request) -> web.Response:
    admin = require_admin(request)
    c = ctx(request)
    body = await read_json(request, CreateAppBody)

    def run(conn: sqlite3.Connection) -> dict[str, Any]:
        now_dt = c.clock.now()
        now = iso(now_dt)
        if conn.execute("SELECT 1 FROM apps WHERE bundle_id = ? OR app_store_id = ?",
                        (body.bundle_id, body.app_store_id)).fetchone():
            raise conflict("Такое приложение уже есть в каталоге", "duplicate_app")
        app_id = repo.new_id("app")
        conn.execute(
            "INSERT INTO apps (id, title, bundle_id, app_store_id, developer, category, color, icon_url, "
            "description, min_ios, hidden, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)",
            (app_id, body.title, body.bundle_id, body.app_store_id, body.developer, body.category, body.color,
             body.icon_url, body.description, body.min_ios, now, now),
        )
        audit.record(conn, now_dt, admin, "app.create", f"app:{app_id}", body.title)
        return _catalog_item(conn, app_id)

    return json_response(await c.db.tx(run))


APP_COLUMNS = ("title", "bundle_id", "app_store_id", "developer", "category", "color", "icon_url",
               "description", "min_ios", "hidden")


@routes.patch("/admin/apps/{id}")
async def patch_app(request: web.Request) -> web.Response:
    admin = require_admin(request)
    c = ctx(request)
    app_id = path_id(request)
    body = await read_json(request, PatchAppBody)

    def run(conn: sqlite3.Connection) -> dict[str, Any]:
        now_dt = c.clock.now()
        if repo.get_app(conn, app_id) is None:
            raise not_found("Приложение не найдено")
        fields = [f for f in APP_COLUMNS if f in body.model_fields_set]
        if ("bundle_id" in fields and conn.execute(
                "SELECT 1 FROM apps WHERE bundle_id = ? AND id != ?", (body.bundle_id, app_id)).fetchone()) or (
                "app_store_id" in fields and conn.execute(
                "SELECT 1 FROM apps WHERE app_store_id = ? AND id != ?", (body.app_store_id, app_id)).fetchone()):
            raise conflict("Такое приложение уже есть в каталоге", "duplicate_app")
        values = [int(v) if isinstance(v, bool) else v for v in (getattr(body, f) for f in fields)]
        assignments = ", ".join(f"{f} = ?" for f in fields)  # имена только из APP_COLUMNS
        conn.execute(f"UPDATE apps SET {assignments}, updated_at = ? WHERE id = ?",
                     (*values, iso(now_dt), app_id))
        audit.record(conn, now_dt, admin, "app.update", f"app:{app_id}", "изменены: " + ", ".join(fields))
        return _catalog_item(conn, app_id)

    return json_response(await c.db.tx(run))


# ── заказы ──────────────────────────────────────────────────────────────────

def admin_orders_json(conn: sqlite3.Connection, rows: list[sqlite3.Row]) -> list[dict[str, Any]]:
    out = []
    users: dict[int, dict[str, Any]] = {}
    for r in rows:
        if r["buyer_id"] not in users:
            users[r["buyer_id"]] = repo.user_json(repo.get_user(conn, r["buyer_id"]))
        item: dict[str, Any] = {
            "id": r["id"],
            "status": r["status"],
            "app_title": r["app_title"],
            "app_color": r["app_color"],
            "seller_name": r["seller_name"],
            "account_masked": r["account_masked"],
            "buyer": users[r["buyer_id"]],
            "price": r["price"],
            "created_at": r["created_at"],
        }
        if r["paid_at"]:
            item["paid_at"] = r["paid_at"]
        if r["dispute_reason"]:
            item["dispute_reason"] = r["dispute_reason"]
        out.append(item)
    return out


ADMIN_ORDER_SQL = (
    "SELECT o.*, a.title AS app_title, a.color AS app_color, s.display_name AS seller_name, "
    "ac.apple_id_masked AS account_masked "
    "FROM orders o JOIN apps a ON a.id = o.app_id JOIN sellers s ON s.id = o.seller_id "
    "JOIN apple_accounts ac ON ac.id = o.account_id"
)


def _admin_order(conn: sqlite3.Connection, order_id: str) -> dict[str, Any]:
    row = conn.execute(ADMIN_ORDER_SQL + " WHERE o.id = ?", (order_id,)).fetchone()
    return admin_orders_json(conn, [row])[0]


@routes.get("/admin/orders")
async def list_orders(request: web.Request) -> web.Response:
    require_admin(request)
    c = ctx(request)
    status = request.query.get("status", "").strip()
    if status and status not in ORDER_STATUSES:
        raise validation("Неизвестный статус заказа")

    def load(conn: sqlite3.Connection) -> list[dict[str, Any]]:
        if status:
            rows = conn.execute(ADMIN_ORDER_SQL + " WHERE o.status = ? ORDER BY o.created_at DESC LIMIT 200",
                                (status,))
        else:
            rows = conn.execute(ADMIN_ORDER_SQL + " ORDER BY o.created_at DESC LIMIT 200")
        return admin_orders_json(conn, rows.fetchall())

    return json_response({"items": await c.db.tx(load)})


@routes.post("/admin/orders/{id}/refund")
async def refund(request: web.Request) -> web.Response:
    admin = require_admin(request)
    c = ctx(request)
    order_id = path_id(request)
    body = await read_json(request, NoteBody, allow_empty=True)
    lock = f"refund:{order_id}"
    if lock in c.locks:
        raise conflict("Возврат уже выполняется", "in_progress")
    c.locks.add(lock)
    try:
        def check(conn: sqlite3.Connection) -> sqlite3.Row:
            order = conn.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
            if order is None:
                raise not_found("Заказ не найден")
            if order["status"] not in ("paid", "delivered", "disputed"):
                raise conflict("Вернуть можно только оплаченный заказ", "invalid_status")
            if not (order["telegram_payment_charge_id"] or order["payment_id"]):
                raise conflict("У заказа нет платежа", "invalid_status")
            return order

        order = await c.db.tx(check)
        await _refund_payment(c, order)

        def finish(conn: sqlite3.Connection) -> dict[str, Any]:
            now_dt = c.clock.now()
            now = iso(now_dt)
            # Деньги уже возвращены — статус ставим в любом случае. Повтор отсекает check (статус refunded)
            # и замок refund:<id>, поэтому событие одно.
            conn.execute(
                "UPDATE orders SET status = 'refunded', refunded_at = ?, admin_note = ?, updated_at = ? WHERE id = ?",
                (now, body.note or None, now, order_id),
            )
            conn.execute("UPDATE twofa_requests SET status = 'expired', code_enc = NULL WHERE order_id = ? "
                         "AND status IN ('waiting', 'answered')", (order_id,))
            audit.record(conn, now_dt, admin, "order.refund", f"order:{order_id}", body.note or None)
            return _admin_order(conn, order_id)

        data = await c.db.tx(finish)
    finally:
        c.locks.discard(lock)
    notifications.order_event(c, order_id, "refunded", actor_id=admin["id"])
    return json_response(data)


@routes.post("/admin/orders/{id}/resolve")
async def resolve(request: web.Request) -> web.Response:
    admin = require_admin(request)
    c = ctx(request)
    order_id = path_id(request)
    body = await read_json(request, NoteBody, allow_empty=True)

    def run(conn: sqlite3.Connection) -> dict[str, Any]:
        now_dt = c.clock.now()
        now = iso(now_dt)
        order = conn.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
        if order is None:
            raise not_found("Заказ не найден")
        if order["status"] != "disputed":
            raise conflict("Закрыть можно только заказ в споре", "invalid_status")
        conn.execute("UPDATE orders SET status = 'completed', completed_at = ?, admin_note = ?, updated_at = ? "
                     "WHERE id = ?", (now, body.note or None, now, order_id))
        audit.record(conn, now_dt, admin, "order.resolve", f"order:{order_id}", body.note or None)
        return _admin_order(conn, order_id)

    data = await c.db.tx(run)
    notifications.order_event(c, order_id, "resolved", actor_id=admin["id"])
    return json_response(data)


@routes.get("/admin/sellers/{id}/accounts")
async def seller_accounts(request: web.Request) -> web.Response:
    require_admin(request)
    c = ctx(request)
    seller_id = path_id(request)

    def load(conn: sqlite3.Connection) -> list[dict[str, Any]]:
        if repo.get_seller(conn, seller_id) is None:
            raise not_found("Продавец не найден")
        rows = conn.execute("SELECT * FROM apple_accounts WHERE seller_id = ? AND deleted = 0 ORDER BY created_at",
                            (seller_id,)).fetchall()
        return repo.accounts_json(conn, rows)

    return json_response({"items": await c.db.tx(load)})


async def _refund_payment(c: Context, order: sqlite3.Row) -> None:
    if order["payment_provider"] == "rollypay":
        raise conflict("Оформите возврат в RollyPay. Статус обновится через вебхук.")
    if order["payment_provider"] == "stars":
        charge_id = order["telegram_payment_charge_id"]
        if c.cfg.dev and charge_id.startswith("dev_"):
            return
        try:
            await c.telegram.refund_star_payment(order["buyer_id"], charge_id)
        except TelegramError as exc:
            if "CHARGE_ALREADY_REFUNDED" not in exc.description.upper():
                log.warning("stars refund failed for %s: %s", order["id"], exc.description)
                raise ApiError(502, "refund_failed", "Не получилось вернуть оплату. Попробуйте позже") from None
        return
    payment_id = order["payment_id"]
    if c.cfg.dev and payment_id.startswith("dev_"):
        return
    try:
        await c.yookassa.refund(payment_id=payment_id, amount=order["price"], idempotence_key=f"refund-{order['id']}")
    except YooKassaError as exc:
        log.warning("yookassa refund failed for %s: %s", order["id"], exc)
        raise ApiError(502, "refund_failed", "Не получилось вернуть оплату. Попробуйте позже") from None


# ── пользователи ────────────────────────────────────────────────────────────

def admin_users_json(conn: sqlite3.Connection, c: Context, rows: list[sqlite3.Row]) -> list[dict[str, Any]]:
    out = []
    ph = repo.placeholders(repo.PAID_STATUSES)
    for r in rows:
        agg = conn.execute(
            f"SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN status IN ({ph}) THEN price ELSE 0 END), 0) AS spent "
            "FROM orders WHERE buyer_id = ? AND paid_at IS NOT NULL",
            (*repo.PAID_STATUSES, r["id"]),
        ).fetchone()
        out.append({
            "user": repo.user_json(r),
            "roles": repo.roles_for(r["id"], repo.get_seller_by_user(conn, r["id"]), c.cfg.admin_ids),
            "banned": bool(r["banned"]),
            "orders": agg["n"],
            "spent": agg["spent"],
            "created_at": r["created_at"],
        })
    return out


@routes.get("/admin/users")
async def list_users(request: web.Request) -> web.Response:
    require_admin(request)
    c = ctx(request)
    query = request.query.get("query", "").strip().lstrip("@")[:64]

    def load(conn: sqlite3.Connection) -> list[dict[str, Any]]:
        if not query:
            rows = conn.execute("SELECT * FROM users ORDER BY last_seen_at DESC LIMIT 100").fetchall()
        else:
            like = "%" + query.casefold().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
            exact_id = int(query) if query.isdigit() and len(query) < 16 else -1
            rows = conn.execute(
                "SELECT * FROM users WHERE id = ? OR casefold(username) LIKE ? ESCAPE '\\' "
                "OR casefold(first_name) LIKE ? ESCAPE '\\' OR casefold(COALESCE(last_name, '')) LIKE ? ESCAPE '\\' "
                "ORDER BY last_seen_at DESC LIMIT 100",
                (exact_id, like, like, like),
            ).fetchall()
        return admin_users_json(conn, c, rows)

    return json_response({"items": await c.db.tx(load)})


@routes.post("/admin/users/{id}/{action}")
async def user_action(request: web.Request) -> web.Response:
    admin = require_admin(request)
    c = ctx(request)
    user_id = path_int(request)
    action = request.match_info["action"]
    if action not in ("ban", "unban"):
        raise not_found()
    body = await read_json(request, NoteBody, allow_empty=True)

    def run(conn: sqlite3.Connection) -> dict[str, Any]:
        now_dt = c.clock.now()
        target = repo.get_user(conn, user_id)
        if target is None:
            raise not_found("Пользователь не найден")
        if action == "ban" and (user_id in c.cfg.admin_ids or user_id == admin["id"]):
            raise conflict("Администратора заблокировать нельзя", "forbidden_target")
        conn.execute("UPDATE users SET banned = ?, ban_note = ? WHERE id = ?",
                     (1 if action == "ban" else 0, body.note or None, user_id))
        audit.record(conn, now_dt, admin, f"user.{action}", f"user:{user_id}", body.note or None)
        return admin_users_json(conn, c, [repo.get_user(conn, user_id)])[0]

    return json_response(await c.db.tx(run))


# ── журнал ──────────────────────────────────────────────────────────────────

@routes.get("/admin/audit")
async def audit_list(request: web.Request) -> web.Response:
    require_admin(request)
    c = ctx(request)
    raw = request.query.get("limit", "100")
    if not raw.isdigit() or not 1 <= int(raw) <= 500:
        raise validation("limit должен быть от 1 до 500")
    limit = int(raw)

    def load(conn: sqlite3.Connection) -> list[dict[str, Any]]:
        rows = conn.execute("SELECT * FROM audit ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
        return [audit.audit_json(r) for r in rows]

    return json_response({"items": await c.db.tx(load)})

