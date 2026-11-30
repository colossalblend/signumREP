"""Продавец: заявка, кабинет, аккаунты Apple ID, приложения на продажу, продажи, коды."""

from __future__ import annotations

import hashlib
import hmac
import logging
import re
import secrets
import sqlite3
from datetime import timedelta
from typing import Any

from aiohttp import web

from .. import audit, repo
from ..context import Context, ctx, current_user, json_response, path_id, rate_bucket, read_json
from ..crypto import DecryptError
from ..errors import ApiError, conflict, forbidden, not_found, rate_limited, validation
from ..ipatool import AccountRef, DriverError, PurchasedApp
from ..schemas import (AccountAppUpdateBody, AccountLoginBody, AccountPasswordBody, AccountPatchBody,
                       SellerApplyBody, TwoFaAnswerBody)
from ..timeutil import day_start, days_between, iso, parse

log = logging.getLogger(__name__)

routes = web.RouteTableDef()

BUSY_MESSAGE = "Аккаунт сейчас занят — освободится после заказа"


def require_seller(request: web.Request, *, write: bool = False) -> sqlite3.Row:
    current_user(request)
    seller = request.get("sm_seller")
    if seller is None or seller["status"] not in ("approved", "suspended"):
        raise forbidden("Кабинет доступен одобренным продавцам")
    if write and seller["status"] != "approved":
        raise forbidden("Кабинет продавца приостановлен администратором")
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
        c.spawn(c.telegram.notify(admin_id, f"Новая заявка продавца: {seller['display_name']}.",
                                  "Открыть админку", "#/admin"))
    return json_response(repo.seller_application_json(seller))


@routes.get("/seller/application")
async def get_application(request: web.Request) -> web.Response:
    current_user(request)
    seller = request.get("sm_seller")
    return json_response(repo.seller_application_json(seller) if seller is not None else None)


# ── кабинет ─────────────────────────────────────────────────────────────────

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
            "SELECT status, price, commission_percent FROM orders WHERE seller_id = ? "
            "AND status IN ('completed', 'paid', 'delivered', 'disputed')", (sid,)
        ):
            net = repo.net_amount(row["price"], row["commission_percent"])
            if row["status"] == "completed":
                balance += net
            else:
                pending += net
        start = day_start(now_dt) - timedelta(days=6)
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
        accounts = conn.execute("SELECT * FROM apple_accounts WHERE seller_id = ? AND deleted = 0",
                                (sid,)).fetchall()
        statuses = [a["status"] for a in repo.accounts_json(conn, accounts)]
        selling = conn.execute(
            "SELECT COUNT(*) FROM account_apps aa JOIN apple_accounts a ON a.id = aa.account_id "
            "WHERE a.seller_id = ? AND a.deleted = 0 AND aa.selling = 1 AND aa.present = 1", (sid,)
        ).fetchone()[0]
        return {
            "seller": repo.seller_public(seller, stats),
            "currency": c.cfg.currency,
            "balance": balance,
            "pending_balance": pending,
            "commission_percent": c.cfg.commission_percent,
            "sales_today": days[6],
            "sales_7d": days,
            "pending_2fa": pending_2fa,
            "accounts_active": statuses.count("active"),
            "accounts_busy": statuses.count("busy"),
            "apps_selling": selling,
        }

    return json_response(await c.db.tx(load))


# ── аккаунты Apple ID ───────────────────────────────────────────────────────

def apple_id_hash(c: Context, apple_id: str) -> str:
    return hmac.new(c.cipher.label_key, apple_id.strip().lower().encode(), hashlib.sha256).hexdigest()


def owned_account(conn: sqlite3.Connection, account_id: str, seller_id: str) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM apple_accounts WHERE id = ? AND seller_id = ? AND deleted = 0",
                       (account_id, seller_id)).fetchone()
    if row is None:
        raise not_found("Аккаунт не найден")
    return row


def is_busy(conn: sqlite3.Connection, account_id: str) -> bool:
    return bool(repo.account_locks(conn, [account_id]))


def account_one(conn: sqlite3.Connection, account_id: str) -> dict[str, Any]:
    row = conn.execute("SELECT * FROM apple_accounts WHERE id = ?", (account_id,)).fetchone()
    return repo.accounts_json(conn, [row])[0]


def account_ref(c: Context, row: sqlite3.Row) -> AccountRef:
    apple_id, password = repo.decrypt_credentials(c.cipher, row["id"], row["credentials_enc"])
    session_key = c.cipher.decrypt(row["session_key_enc"], associated_data=row["id"] + ":session")
    return AccountRef(id=row["id"], apple_id=apple_id, password=password, session_key=session_key)


def _count_login_attempt(conn: sqlite3.Connection, c: Context, seller_id: str) -> None:
    """Не больше N попыток входа в Apple ID в час на продавца."""
    now_dt = c.clock.now()
    since = iso(now_dt - timedelta(hours=1))
    conn.execute("DELETE FROM login_attempts WHERE at <= ?", (since,))
    rows = conn.execute("SELECT at FROM login_attempts WHERE seller_id = ? AND at > ? ORDER BY at",
                        (seller_id, since)).fetchall()
    if len(rows) >= c.cfg.login_attempts_per_hour:
        retry = (parse(rows[0]["at"]) + timedelta(hours=1) - now_dt).total_seconds()
        raise rate_limited(retry)
    conn.execute("INSERT INTO login_attempts (seller_id, at) VALUES (?, ?)", (seller_id, iso(now_dt)))


async def _attempt(c: Context, seller_id: str) -> None:
    # Отдельная транзакция: попытка засчитывается, даже если вход затем не удался.
    await c.db.tx(_count_login_attempt, c, seller_id)


class _AccountLock:
    """Одна операция входа/синхронизации на аккаунт одновременно."""

    def __init__(self, c: Context, account_id: str):
        self.c, self.key = c, f"account:{account_id}"

    def __enter__(self) -> None:
        if self.key in self.c.locks:
            raise conflict("С этим аккаунтом уже идёт операция, подождите", "in_progress")
        self.c.locks.add(self.key)

    def __exit__(self, *exc: object) -> None:
        self.c.locks.discard(self.key)


def _save_purchases(conn: sqlite3.Connection, c: Context, account_id: str, apps: list[PurchasedApp]) -> None:
    """Обновить покупки аккаунта; новые приложения добавить в каталог (скрытыми без auto_publish)."""
    now_dt = c.clock.now()
    now = iso(now_dt)
    conn.execute("UPDATE account_apps SET present = 0 WHERE account_id = ?", (account_id,))
    for app in apps:
        catalog = conn.execute("SELECT id FROM apps WHERE app_store_id = ? OR bundle_id = ?",
                               (app.app_store_id, app.bundle_id)).fetchone()
        if catalog is None:
            app_id = repo.new_id("app")
            conn.execute(
                "INSERT INTO apps (id, title, bundle_id, app_store_id, developer, category, color, icon_url, "
                "description, min_ios, hidden, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?, 'utilities', ?, ?, '', '15.0', ?, ?, ?)",
                (app_id, app.title, app.bundle_id, app.app_store_id, app.developer or "—",
                 _color_for(app.bundle_id), app.icon_url, 0 if c.cfg.auto_publish else 1, now, now),
            )
            audit.record(conn, now_dt, None, "app.autoadd", f"app:{app_id}", app.title)
        else:
            app_id = catalog["id"]
        conn.execute(
            """
            INSERT INTO account_apps (id, account_id, app_store_id, bundle_id, title, developer, icon_url, version,
                                      app_id, present, selling, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?)
            ON CONFLICT(account_id, app_store_id) DO UPDATE SET
                bundle_id = excluded.bundle_id, title = excluded.title, developer = excluded.developer,
                icon_url = excluded.icon_url, version = excluded.version, app_id = excluded.app_id,
                present = 1, updated_at = excluded.updated_at
            """,
            (repo.new_id("off"), account_id, app.app_store_id, app.bundle_id, app.title, app.developer,
             app.icon_url, app.version, app_id, now),
        )
    # Пропавшие из покупок приложения снимаются с продажи.
    conn.execute("UPDATE account_apps SET selling = 0 WHERE account_id = ? AND present = 0", (account_id,))
    conn.execute("UPDATE apple_accounts SET last_sync_at = ?, updated_at = ? WHERE id = ?", (now, now, account_id))


def _color_for(seed: str) -> str:
    digest = hashlib.sha256(seed.encode()).digest()
    return "#%02x%02x%02x" % (64 + digest[0] % 160, 64 + digest[1] % 160, 64 + digest[2] % 160)


async def _sync(c: Context, ref: AccountRef) -> None:
    try:
        apps = await c.driver.purchases(ref)
    except DriverError as exc:
        if exc.relogin:
            def mark(conn: sqlite3.Connection) -> None:
                conn.execute("UPDATE apple_accounts SET login_state = 'failed', error = ?, updated_at = ? "
                             "WHERE id = ?", ("Нужно войти заново: обновите пароль", iso(c.clock.now()), ref.id))

            await c.db.tx(mark)
            raise conflict("Нужно войти в аккаунт заново", "relogin_required") from None
        raise ApiError(502, "apple_unavailable", exc.message) from None
    await c.db.tx(_save_purchases, c, ref.id, apps)


async def _finish_login(c: Context, ref: AccountRef, result_name: str | None, storefront: str | None,
                        actor: sqlite3.Row) -> None:
    def save(conn: sqlite3.Connection) -> None:
        now_dt = c.clock.now()
        conn.execute(
            "UPDATE apple_accounts SET login_state = 'ok', error = NULL, name = COALESCE(?, name), "
            "storefront = COALESCE(?, storefront), updated_at = ? WHERE id = ?",
            (result_name, storefront if storefront and re.fullmatch(r"[A-Z]{2}", storefront) else None,
             iso(now_dt), ref.id))
        audit.record(conn, now_dt, actor, "account.login", f"account:{ref.id}")

    await c.db.tx(save)
    try:
        await _sync(c, ref)
    except ApiError as exc:
        log.warning("sync after login failed: %s", exc.code)


@routes.get("/seller/accounts")
async def list_accounts(request: web.Request) -> web.Response:
    c = ctx(request)
    seller = require_seller(request)

    def load(conn: sqlite3.Connection) -> list[dict[str, Any]]:
        rows = conn.execute("SELECT * FROM apple_accounts WHERE seller_id = ? AND deleted = 0 ORDER BY created_at",
                            (seller["id"],)).fetchall()
        return repo.accounts_json(conn, rows)

    return json_response({"items": await c.db.tx(load)})


@routes.post("/seller/accounts")
@rate_bucket("accounts")
async def add_account(request: web.Request) -> web.Response:
    c = ctx(request)
    user = current_user(request)
    seller = require_seller(request, write=True)
    body = await read_json(request, AccountLoginBody)
    digest = apple_id_hash(c, body.apple_id)

    def precheck(conn: sqlite3.Connection) -> None:
        if conn.execute("SELECT 1 FROM apple_accounts WHERE apple_id_hash = ? AND deleted = 0",
                        (digest,)).fetchone():
            raise conflict("Этот Apple ID уже добавлен", "account_exists")
        count = conn.execute("SELECT COUNT(*) FROM apple_accounts WHERE seller_id = ? AND deleted = 0",
                             (seller["id"],)).fetchone()[0]
        if count >= c.cfg.max_accounts_per_seller:
            raise conflict(f"Можно добавить не больше {c.cfg.max_accounts_per_seller} аккаунтов", "too_many_accounts")

    await c.db.tx(precheck)
    await _attempt(c, seller["id"])
    account_id = repo.new_id("acc")
    ref = AccountRef(id=account_id, apple_id=body.apple_id, password=body.password,
                     session_key=secrets.token_urlsafe(32))
    with _AccountLock(c, account_id):
        try:
            result = await c.driver.login(ref)
        except DriverError as exc:
            await c.driver.forget(account_id)
            raise ApiError(422, "login_failed", exc.message) from None

        def insert(conn: sqlite3.Connection) -> None:
            precheck(conn)
            now_dt = c.clock.now()
            now = iso(now_dt)
            conn.execute(
                "INSERT INTO apple_accounts (id, seller_id, apple_id_hash, apple_id_masked, credentials_enc, "
                "session_key_enc, storefront, login_state, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, 'needs_code', ?, ?)",
                (account_id, seller["id"], digest, repo.mask_apple_id(body.apple_id),
                 repo.encrypt_credentials(c.cipher, account_id, body.apple_id, body.password),
                 c.cipher.encrypt(ref.session_key, associated_data=account_id + ":session"),
                 "US", now, now),
            )
            audit.record(conn, now_dt, user, "account.add", f"account:{account_id}")

        await c.db.tx(insert)
        if not result.needs_code:
            await _finish_login(c, ref, result.name, result.storefront, user)
    return json_response({"account": await c.db.tx(account_one, account_id), "needs_code": result.needs_code})


@routes.post("/seller/accounts/{id}/code")
@rate_bucket("accounts")
async def account_code(request: web.Request) -> web.Response:
    c = ctx(request)
    user = current_user(request)
    seller = require_seller(request, write=True)
    account_id = path_id(request)
    body = await read_json(request, TwoFaAnswerBody)
    row = await c.db.tx(owned_account, account_id, seller["id"])
    if row["login_state"] != "needs_code":
        raise conflict("Код сейчас не нужен", "code_not_expected")
    await _attempt(c, seller["id"])
    ref = account_ref(c, row)
    with _AccountLock(c, account_id):
        try:
            result = await c.driver.login(ref, body.code)
        except DriverError as exc:
            if exc.bad_code:
                raise ApiError(422, "code_invalid", "Код не подошёл. Попробуйте ещё раз") from None
            message = exc.message

            def fail(conn: sqlite3.Connection) -> None:
                conn.execute("UPDATE apple_accounts SET login_state = 'failed', error = ?, updated_at = ? "
                             "WHERE id = ?", (message, iso(c.clock.now()), account_id))

            await c.db.tx(fail)
            return json_response(await c.db.tx(account_one, account_id))
        if result.needs_code:
            raise ApiError(422, "code_invalid", "Код не подошёл. Попробуйте ещё раз")
        await _finish_login(c, ref, result.name, result.storefront, user)
    return json_response(await c.db.tx(account_one, account_id))


@routes.post("/seller/accounts/{id}/password")
@rate_bucket("accounts")
async def account_password(request: web.Request) -> web.Response:
    c = ctx(request)
    user = current_user(request)
    seller = require_seller(request, write=True)
    account_id = path_id(request)
    body = await read_json(request, AccountPasswordBody)

    def check(conn: sqlite3.Connection) -> sqlite3.Row:
        row = owned_account(conn, account_id, seller["id"])
        if is_busy(conn, account_id):
            raise conflict(BUSY_MESSAGE, "account_busy")
        return row

    row = await c.db.tx(check)
    await _attempt(c, seller["id"])
    old = account_ref(c, row)
    ref = AccountRef(id=account_id, apple_id=old.apple_id, password=body.password, session_key=old.session_key)
    with _AccountLock(c, account_id):
        try:
            result = await c.driver.login(ref)
            state, error = ("needs_code" if result.needs_code else "ok"), None
        except DriverError as exc:
            result, state, error = None, "failed", exc.message

        def save(conn: sqlite3.Connection) -> None:
            now_dt = c.clock.now()
            if is_busy(conn, account_id):
                raise conflict(BUSY_MESSAGE, "account_busy")
            if state == "failed":
                conn.execute("UPDATE apple_accounts SET login_state = 'failed', error = ?, updated_at = ? "
                             "WHERE id = ?", (error, iso(now_dt), account_id))
            else:
                conn.execute(
                    "UPDATE apple_accounts SET credentials_enc = ?, login_state = ?, error = NULL, updated_at = ? "
                    "WHERE id = ?",
                    (repo.encrypt_credentials(c.cipher, account_id, ref.apple_id, ref.password), state,
                     iso(now_dt), account_id))
            audit.record(conn, now_dt, user, "account.password", f"account:{account_id}",
                         "вход выполнен" if state == "ok" else "нужен код" if state == "needs_code" else "вход не удался")

        await c.db.tx(save)
        if result is not None and state == "ok":
            await _finish_login(c, ref, result.name, result.storefront, user)
    return json_response({"account": await c.db.tx(account_one, account_id), "needs_code": state == "needs_code"})


@routes.post("/seller/accounts/{id}/sync")
@rate_bucket("accounts")
async def account_sync(request: web.Request) -> web.Response:
    c = ctx(request)
    seller = require_seller(request)
    account_id = path_id(request)
    row = await c.db.tx(owned_account, account_id, seller["id"])
    if row["login_state"] != "ok":
        raise conflict("Сначала войдите в аккаунт", "relogin_required")
    try:
        ref = account_ref(c, row)
    except (DecryptError, ValueError, KeyError):
        raise ApiError(500, "internal", "Не получилось открыть аккаунт. Войдите заново") from None
    with _AccountLock(c, account_id):
        await _sync(c, ref)
    return json_response(await c.db.tx(account_one, account_id))


@routes.patch("/seller/accounts/{id}")
@rate_bucket("accounts")
async def patch_account(request: web.Request) -> web.Response:
    c = ctx(request)
    user = current_user(request)
    seller = require_seller(request)
    account_id = path_id(request)
    body = await read_json(request, AccountPatchBody)
    if body.enabled and seller["status"] != "approved":
        raise forbidden("Кабинет продавца приостановлен администратором")

    def run(conn: sqlite3.Connection) -> dict[str, Any]:
        now_dt = c.clock.now()
        owned_account(conn, account_id, seller["id"])
        if not body.enabled and is_busy(conn, account_id):
            raise conflict(BUSY_MESSAGE, "account_busy")
        conn.execute("UPDATE apple_accounts SET enabled = ?, updated_at = ? WHERE id = ?",
                     (1 if body.enabled else 0, iso(now_dt), account_id))
        audit.record(conn, now_dt, user, "account.enable" if body.enabled else "account.disable",
                     f"account:{account_id}")
        return account_one(conn, account_id)

    return json_response(await c.db.tx(run))


@routes.delete("/seller/accounts/{id}")
@rate_bucket("accounts")
async def delete_account(request: web.Request) -> web.Response:
    c = ctx(request)
    user = current_user(request)
    seller = require_seller(request)
    account_id = path_id(request)

    def run(conn: sqlite3.Connection) -> None:
        now_dt = c.clock.now()
        owned_account(conn, account_id, seller["id"])
        if is_busy(conn, account_id):
            raise conflict(BUSY_MESSAGE, "account_busy")
        conn.execute(
            "UPDATE apple_accounts SET deleted = 1, enabled = 0, credentials_enc = NULL, session_key_enc = NULL, "
            "updated_at = ? WHERE id = ?", (iso(now_dt), account_id))
        conn.execute("UPDATE account_apps SET selling = 0 WHERE account_id = ?", (account_id,))
        audit.record(conn, now_dt, user, "account.delete", f"account:{account_id}")

    with _AccountLock(c, account_id):
        await c.db.tx(run)
        await c.driver.forget(account_id)
    return json_response({"ok": True})


@routes.get("/seller/accounts/{id}/apps")
async def account_apps(request: web.Request) -> web.Response:
    c = ctx(request)
    seller = require_seller(request)
    account_id = path_id(request)

    def load(conn: sqlite3.Connection) -> list[dict[str, Any]]:
        owned_account(conn, account_id, seller["id"])
        rows = conn.execute("SELECT * FROM account_apps WHERE account_id = ? AND present = 1 "
                            "ORDER BY selling DESC, title", (account_id,)).fetchall()
        return repo.account_apps_json(conn, rows)

    return json_response({"items": await c.db.tx(load)})


@routes.put("/seller/accounts/{id}/apps/{app_store_id}")
@rate_bucket("accounts")
async def update_account_app(request: web.Request) -> web.Response:
    c = ctx(request)
    user = current_user(request)
    seller = require_seller(request)
    account_id = path_id(request)
    store_id = request.match_info.get("app_store_id", "")
    if not store_id.isdigit() or len(store_id) > 20:
        raise not_found("Приложение не найдено")
    body = await read_json(request, AccountAppUpdateBody)
    if body.selling and seller["status"] != "approved":
        raise forbidden("Кабинет продавца приостановлен администратором")

    def run(conn: sqlite3.Connection) -> dict[str, Any]:
        now_dt = c.clock.now()
        owned_account(conn, account_id, seller["id"])
        row = conn.execute("SELECT * FROM account_apps WHERE account_id = ? AND app_store_id = ? AND present = 1",
                           (account_id, store_id)).fetchone()
        if row is None:
            raise not_found("Приложение не найдено в покупках аккаунта")
        if body.selling and row["app_id"] is None:
            raise validation("Это приложение пока нельзя продавать")
        price = body.price if body.price is not None else row["price"]
        conn.execute("UPDATE account_apps SET selling = ?, price = ?, updated_at = ? WHERE id = ?",
                     (1 if body.selling else 0, price, iso(now_dt), row["id"]))
        audit.record(conn, now_dt, user, "account_app.update", f"account:{account_id}",
                     f"app:{store_id}, продажа {'вкл' if body.selling else 'выкл'}, цена {price}")
        updated = conn.execute("SELECT * FROM account_apps WHERE id = ?", (row["id"],)).fetchone()
        return repo.account_apps_json(conn, [updated])[0]

    return json_response(await c.db.tx(run))


# ── продажи ─────────────────────────────────────────────────────────────────

@routes.get("/seller/orders")
async def seller_orders(request: web.Request) -> web.Response:
    c = ctx(request)
    seller = require_seller(request)

    def load(conn: sqlite3.Connection) -> list[dict[str, Any]]:
        rows = conn.execute(
            "SELECT o.*, a.title AS app_title, a.color AS app_color, ac.apple_id_masked AS account_masked "
            "FROM orders o JOIN apps a ON a.id = o.app_id JOIN apple_accounts ac ON ac.id = o.account_id "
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
                "account_masked": r["account_masked"],
                "price": r["price"],
                "buyer_label": repo.buyer_label(c.cipher, r["buyer_id"]),
                "created_at": r["created_at"],
            }
            if r["paid_at"]:
                item["paid_at"] = r["paid_at"]
            out.append(item)
        return out

    return json_response({"items": await c.db.tx(load)})


# ── коды 2FA ────────────────────────────────────────────────────────────────

def _twofa_seller_view(conn: sqlite3.Connection, c: Context, row: sqlite3.Row) -> dict[str, Any]:
    order = conn.execute(
        "SELECT o.buyer_id, a.title, ac.apple_id_masked FROM orders o JOIN apps a ON a.id = o.app_id "
        "JOIN apple_accounts ac ON ac.id = o.account_id WHERE o.id = ?", (row["order_id"],)).fetchone()
    return repo.twofa_json(row, c.clock.now(), app_title=order["title"], account_masked=order["apple_id_masked"],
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
    if order is None or order["seller_id"] != seller["id"]:
        raise not_found("Запрос не найден")
    fresh = repo.get_seller(conn, seller["id"])
    if fresh is None or fresh["status"] != "approved":
        raise forbidden("Кабинет продавца приостановлен администратором")
    if order["status"] not in ("paid", "delivered") or not order["access_until"] or now >= order["access_until"]:
        raise conflict("Заказ уже закрыт", "twofa_closed")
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
    # Приостановленный продавец кодов не передаёт (его аккаунты уже скрыты из каталога).
    seller = require_seller(request, write=True)
    request_id = path_id(request)
    body = await read_json(request, TwoFaAnswerBody)
    data, buyer_id = await c.db.tx(_answer_2fa, c, current_user(request), seller, request_id, body.code)
    c.spawn(c.telegram.notify(buyer_id, "Продавец прислал код. Он виден в заказе 5 минут.", "Открыть заказ",
                              f"#/orders/{data['order_id']}"))
    return json_response(data)
