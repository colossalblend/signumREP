"""Продавец: заявка, панель, предложения, продажи, ответы на 2FA."""

from __future__ import annotations

import sqlite3
from datetime import timedelta
from typing import Any

from aiohttp import web

from .. import audit, repo
from ..context import Context, ctx, current_user, json_response, path_id, rate_bucket, read_json
from ..errors import conflict, forbidden, not_found
from ..schemas import CreateOfferBody, PatchOfferBody, SellerApplyBody, TwoFaAnswerBody
from ..timeutil import day_start, days_between, iso, parse

routes = web.RouteTableDef()


def require_seller(request: web.Request, *, write: bool = False) -> sqlite3.Row:
    current_user(request)
    seller = request.get("sm_seller")
    if seller is None or seller["status"] not in ("approved", "suspended"):
        raise forbidden("Раздел доступен только одобренным продавцам")
    if write and seller["status"] != "approved":
        raise forbidden("Аккаунт продавца приостановлен администрацией")
    return seller


# ── заявка ──────────────────────────────────────────────────────────────────

def _apply(conn: sqlite3.Connection, c: Context, user: sqlite3.Row, body: SellerApplyBody) -> sqlite3.Row:
    now_dt = c.clock.now()
    now = iso(now_dt)
    seller = repo.get_seller_by_user(conn, user["id"])
    if seller is not None and seller["status"] in ("approved", "suspended"):
        raise conflict("Вы уже продавец", "already_seller")
    if seller is None:
        seller_id = repo.new_id("sel")
        conn.execute(
            "INSERT INTO sellers (id, user_id, status, display_name, about, contact, submitted_at, updated_at) "
            "VALUES (?, ?, 'pending', ?, ?, ?, ?, ?)",
            (seller_id, user["id"], body.display_name, body.about, body.contact, now, now),
        )
    else:
        seller_id = seller["id"]
        conn.execute(
            "UPDATE sellers SET status = 'pending', display_name = ?, about = ?, contact = ?, note = NULL, "
            "submitted_at = ?, updated_at = ? WHERE id = ?",
            (body.display_name, body.about, body.contact, now, now, seller_id),
        )
    audit.record(conn, now_dt, user, "seller.apply", f"seller:{seller_id}")
    return repo.get_seller(conn, seller_id)


@routes.post("/seller/apply")
async def apply(request: web.Request) -> web.Response:
    c = ctx(request)
    user = current_user(request)
    body = await read_json(request, SellerApplyBody)
    seller = await c.db.tx(_apply, c, user, body)
    for admin_id in c.cfg.admin_ids:
        c.spawn(c.telegram.notify(admin_id, f"Новая заявка продавца: {seller['display_name']}.", "Открыть админку"))
    return json_response(repo.seller_application_json(seller))


@routes.get("/seller/apply")
async def get_application(request: web.Request) -> web.Response:
    """Дополнительно к контракту: текущая заявка (SellerApplication) или null."""
    current_user(request)
    seller = request.get("sm_seller")
    return json_response(repo.seller_application_json(seller) if seller is not None else None)


# ── панель ──────────────────────────────────────────────────────────────────

@routes.get("/seller/dashboard")
async def dashboard(request: web.Request) -> web.Response:
    c = ctx(request)
    seller = require_seller(request)

    def load(conn: sqlite3.Connection) -> dict[str, Any]:
        now_dt = c.clock.now()
        sid = seller["id"]
        stats = repo.seller_stats(conn, [sid])
        balance = pending = 0
        for row in conn.execute(
            "SELECT status, price_stars, commission_percent FROM orders WHERE seller_id = ? "
            "AND status IN ('completed', 'paid', 'delivered', 'disputed')", (sid,)
        ):
            net = repo.net_amount(row["price_stars"], row["commission_percent"])
            if row["status"] == "completed":
                balance += net
            else:
                pending += net
        today = day_start(now_dt)
        start = today - timedelta(days=6)
        days = [0] * 7
        for row in conn.execute(
            f"SELECT paid_at FROM orders WHERE seller_id = ? AND paid_at >= ? "
            f"AND status IN ({repo.placeholders(repo.PAID_STATUSES)})",
            (sid, iso(start), *repo.PAID_STATUSES),
        ):
            index = days_between(start, parse(row["paid_at"]))
            if 0 <= index < 7:
                days[index] += 1
        pending_2fa = conn.execute(
            "SELECT COUNT(*) FROM twofa_requests WHERE seller_id = ? AND status = 'waiting' AND expires_at > ?",
            (sid, iso(now_dt)),
        ).fetchone()[0]
        active = conn.execute(
            "SELECT COUNT(*) FROM offers WHERE seller_id = ? AND active = 1 AND deleted = 0", (sid,)
        ).fetchone()[0]
        return {
            "seller": repo.seller_public(seller, stats),
            "balance_stars": balance,
            "pending_stars": pending,
            "commission_percent": c.cfg.commission_percent,
            "sales_today": days[6],
            "sales_7d": days,
            "pending_2fa": pending_2fa,
            "active_offers": active,
        }

    return json_response(await c.db.tx(load))


# ── предложения ─────────────────────────────────────────────────────────────

def offers_json(conn: sqlite3.Connection, rows: list[sqlite3.Row]) -> list[dict[str, Any]]:
    if not rows:
        return []
    ids = [r["id"] for r in rows]
    app_ids = list({r["app_id"] for r in rows})
    apps = {a["id"]: a for a in conn.execute(
        f"SELECT * FROM apps WHERE id IN ({repo.placeholders(app_ids)})", app_ids)}
    used = repo.used_slots(conn, ids)
    sales = {r["offer_id"]: r["n"] for r in conn.execute(
        f"SELECT offer_id, COUNT(*) AS n FROM orders WHERE status = 'completed' AND offer_id IN "
        f"({repo.placeholders(ids)}) GROUP BY offer_id", ids)}
    return [{
        "id": r["id"],
        "app": repo.app_pick(apps[r["app_id"]], repo.OFFER_APP_FIELDS),
        "price_stars": r["price_stars"],
        "storefront": r["storefront"],
        "apple_id_masked": r["apple_id_masked"],
        "slots": r["slots"],
        "slots_left": repo.slots_left(r, used),
        "active": bool(r["active"]),
        "sales": sales.get(r["id"], 0),
        "created_at": r["created_at"],
    } for r in rows]


@routes.get("/seller/offers")
async def list_offers(request: web.Request) -> web.Response:
    c = ctx(request)
    seller = require_seller(request)

    def load(conn: sqlite3.Connection) -> list[dict[str, Any]]:
        rows = conn.execute("SELECT * FROM offers WHERE seller_id = ? AND deleted = 0 ORDER BY created_at DESC",
                            (seller["id"],)).fetchall()
        return offers_json(conn, rows)

    return json_response({"items": await c.db.tx(load)})


def _create_offer(conn: sqlite3.Connection, c: Context, user: sqlite3.Row, seller: sqlite3.Row,
                  body: CreateOfferBody) -> dict[str, Any]:
    now_dt = c.clock.now()
    now = iso(now_dt)
    app = repo.get_app(conn, body.app_id)
    if app is None or app["hidden"]:
        raise not_found("Приложение не найдено")
    count = conn.execute("SELECT COUNT(*) FROM offers WHERE seller_id = ? AND deleted = 0",
                         (seller["id"],)).fetchone()[0]
    if count >= c.cfg.max_offers_per_seller:
        raise conflict(f"Не больше {c.cfg.max_offers_per_seller} предложений на продавца", "too_many_offers")
    duplicate = conn.execute(
        "SELECT 1 FROM offers WHERE seller_id = ? AND app_id = ? AND storefront = ? AND deleted = 0",
        (seller["id"], body.app_id, body.storefront),
    ).fetchone()
    if duplicate:
        raise conflict("У вас уже есть предложение для этого приложения и региона", "duplicate_offer")
    offer_id = repo.new_id("off")
    blob = repo.encrypt_credentials(c.cipher, offer_id, body.apple_id, body.apple_password)
    conn.execute(
        "INSERT INTO offers (id, seller_id, app_id, price_stars, storefront, credentials_enc, apple_id_masked, "
        "slots, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)",
        (offer_id, seller["id"], body.app_id, body.price_stars, body.storefront, blob,
         repo.mask_apple_id(body.apple_id), body.slots, now, now),
    )
    audit.record(conn, now_dt, user, "offer.create", f"offer:{offer_id}",
                 f"app:{body.app_id}, {body.price_stars} XTR, слотов {body.slots}, {body.storefront}")
    row = conn.execute("SELECT * FROM offers WHERE id = ?", (offer_id,)).fetchone()
    return offers_json(conn, [row])[0]


@routes.post("/seller/offers")
@rate_bucket("offers")
async def create_offer(request: web.Request) -> web.Response:
    c = ctx(request)
    seller = require_seller(request, write=True)
    body = await read_json(request, CreateOfferBody)
    return json_response(await c.db.tx(_create_offer, c, current_user(request), seller, body))


def _owned_offer(conn: sqlite3.Connection, offer_id: str, seller_id: str) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM offers WHERE id = ? AND seller_id = ? AND deleted = 0",
                       (offer_id, seller_id)).fetchone()
    if row is None:
        raise not_found("Предложение не найдено")
    return row


def _patch_offer(conn: sqlite3.Connection, c: Context, user: sqlite3.Row, seller: sqlite3.Row, offer_id: str,
                 body: PatchOfferBody) -> dict[str, Any]:
    now_dt = c.clock.now()
    offer = _owned_offer(conn, offer_id, seller["id"])
    fields = body.model_fields_set
    sets: dict[str, Any] = {}
    if "price_stars" in fields:
        sets["price_stars"] = body.price_stars
    if "slots" in fields:
        sets["slots"] = body.slots
    if "active" in fields:
        sets["active"] = 1 if body.active else 0
    if fields & {"apple_id", "apple_password"}:
        apple_id, password = repo.decrypt_credentials(c.cipher, offer_id, offer["credentials_enc"])
        apple_id = body.apple_id if "apple_id" in fields else apple_id
        password = body.apple_password if "apple_password" in fields else password
        sets["credentials_enc"] = repo.encrypt_credentials(c.cipher, offer_id, apple_id, password)
        sets["apple_id_masked"] = repo.mask_apple_id(apple_id)
    sets["updated_at"] = iso(now_dt)
    # Имена колонок — только из фиксированного набора выше.
    assignments = ", ".join(f"{name} = ?" for name in sets)
    conn.execute(f"UPDATE offers SET {assignments} WHERE id = ?", (*sets.values(), offer_id))
    changed = sorted(fields)
    audit.record(conn, now_dt, user, "offer.update", f"offer:{offer_id}", "изменены: " + ", ".join(changed))
    row = conn.execute("SELECT * FROM offers WHERE id = ?", (offer_id,)).fetchone()
    return offers_json(conn, [row])[0]


@routes.patch("/seller/offers/{id}")
@rate_bucket("offers")
async def patch_offer(request: web.Request) -> web.Response:
    c = ctx(request)
    seller = require_seller(request)
    offer_id = path_id(request)
    body = await read_json(request, PatchOfferBody)
    # Приостановленный продавец может только снять предложение с продажи.
    if seller["status"] != "approved" and not (body.model_fields_set == {"active"} and body.active is False):
        raise forbidden("Аккаунт продавца приостановлен администрацией")
    return json_response(await c.db.tx(_patch_offer, c, current_user(request), seller, offer_id, body))


@routes.delete("/seller/offers/{id}")
@rate_bucket("offers")
async def delete_offer(request: web.Request) -> web.Response:
    c = ctx(request)
    seller = require_seller(request)
    offer_id = path_id(request)
    user = current_user(request)

    def remove(conn: sqlite3.Connection) -> None:
        now_dt = c.clock.now()
        _owned_offer(conn, offer_id, seller["id"])
        # Мягкое удаление: оплаченным заказам данные ещё нужны; стираются фоновой задачей.
        conn.execute("UPDATE offers SET deleted = 1, active = 0, updated_at = ? WHERE id = ?",
                     (iso(now_dt), offer_id))
        audit.record(conn, now_dt, user, "offer.delete", f"offer:{offer_id}")

    await c.db.tx(remove)
    return json_response({"ok": True})


# ── продажи ─────────────────────────────────────────────────────────────────

@routes.get("/seller/orders")
async def seller_orders(request: web.Request) -> web.Response:
    c = ctx(request)
    seller = require_seller(request)

    def load(conn: sqlite3.Connection) -> list[dict[str, Any]]:
        rows = conn.execute(
            "SELECT o.*, a.title AS app_title, a.color AS app_color FROM orders o JOIN apps a ON a.id = o.app_id "
            "WHERE o.seller_id = ? AND o.status NOT IN ('pending_payment', 'expired') "
            "ORDER BY o.created_at DESC, o.id LIMIT 200",
            (seller["id"],),
        ).fetchall()
        out = []
        for r in rows:
            item: dict[str, Any] = {
                "id": r["id"],
                "status": r["status"],
                "app_title": r["app_title"],
                "app_color": r["app_color"],
                "price_stars": r["price_stars"],
                "buyer_label": repo.buyer_label(c.cipher, r["buyer_id"]),
                "created_at": r["created_at"],
            }
            if r["paid_at"]:
                item["paid_at"] = r["paid_at"]
            out.append(item)
        return out

    return json_response({"items": await c.db.tx(load)})


# ── 2FA ─────────────────────────────────────────────────────────────────────

def _twofa_seller_view(conn: sqlite3.Connection, c: Context, row: sqlite3.Row) -> dict[str, Any]:
    order = conn.execute("SELECT o.buyer_id, a.title FROM orders o JOIN apps a ON a.id = o.app_id WHERE o.id = ?",
                         (row["order_id"],)).fetchone()
    return repo.twofa_json(row, c.clock.now(), app_title=order["title"],
                           buyer=repo.buyer_label(c.cipher, order["buyer_id"]))


@routes.get("/seller/2fa")
async def list_2fa(request: web.Request) -> web.Response:
    c = ctx(request)
    seller = require_seller(request)

    def load(conn: sqlite3.Connection) -> list[dict[str, Any]]:
        rows = conn.execute(
            "SELECT * FROM twofa_requests WHERE seller_id = ? AND status = 'waiting' AND expires_at > ? "
            "ORDER BY created_at",
            (seller["id"], iso(c.clock.now())),
        ).fetchall()
        return [_twofa_seller_view(conn, c, r) for r in rows]

    return json_response({"items": await c.db.tx(load)})


def _answer_2fa(conn: sqlite3.Connection, c: Context, user: sqlite3.Row, seller: sqlite3.Row, request_id: str,
                code: str) -> tuple[dict[str, Any], int]:
    now_dt = c.clock.now()
    now = iso(now_dt)
    row = conn.execute("SELECT * FROM twofa_requests WHERE id = ? AND seller_id = ?",
                       (request_id, seller["id"])).fetchone()
    if row is None:
        raise not_found("Запрос не найден")
    if row["status"] != "waiting" or now >= row["expires_at"]:
        raise conflict("Запрос уже закрыт или истёк", "twofa_closed")
    order = conn.execute("SELECT * FROM orders WHERE id = ?", (row["order_id"],)).fetchone()
    if order["status"] not in ("paid", "delivered") or not order["access_until"] or now >= order["access_until"]:
        raise conflict("Заказ больше не принимает коды", "twofa_closed")
    conn.execute(
        "UPDATE twofa_requests SET status = 'answered', code_enc = ?, answered_at = ?, expires_at = ? WHERE id = ?",
        (c.cipher.encrypt(code, associated_data=request_id), now,
         iso(now_dt + timedelta(seconds=c.cfg.twofa_code_ttl)), request_id),
    )
    audit.record(conn, now_dt, user, "twofa.answer", f"order:{row['order_id']}", f"twofa:{request_id}")
    updated = conn.execute("SELECT * FROM twofa_requests WHERE id = ?", (request_id,)).fetchone()
    return _twofa_seller_view(conn, c, updated), order["buyer_id"]


@routes.post("/seller/2fa/{id}")
@rate_bucket("twofa")
async def answer_2fa(request: web.Request) -> web.Response:
    c = ctx(request)
    seller = require_seller(request)
    request_id = path_id(request)
    body = await read_json(request, TwoFaAnswerBody)
    data, buyer_id = await c.db.tx(_answer_2fa, c, current_user(request), seller, request_id, body.code)
    c.spawn(c.telegram.notify(buyer_id, "Продавец прислал код подтверждения Apple ID. "
                                        "Откройте заказ в Signum Market — код виден 5 минут.", "Открыть заказ"))
    return json_response(data)
