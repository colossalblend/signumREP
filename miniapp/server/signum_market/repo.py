"""Общие запросы к БД и сериализация в формы из web/src/api/types.ts.

Все функции синхронные и принимают соединение — их вызывают внутри
Database.tx(). SQL только параметризованный.

Рейтинг продавца (детерминированный):
    завершённый заказ = оценка 5, заказ в споре или возвращённый = оценка 1,
    плюс 5 «априорных» оценок 4.0, чтобы новый продавец начинал с 4.0, а не с 5.0:
        rating = (5·completed + 1·bad + 4.0·5) / (completed + bad + 5), одна цифра после запятой.
    Спор, закрытый в пользу продавца, становится completed и считается как 5.
verified = продавец одобрен, ≥ 10 завершённых продаж и рейтинг ≥ 4.5.
sales = число завершённых (completed) заказов.
"""

from __future__ import annotations

import json
import secrets
import sqlite3
from datetime import datetime
from typing import Any, Iterable

from .auth import TelegramUser
from .crypto import Cipher
from .timeutil import iso

# Пока по аккаунту есть заказ в этих статусах, аккаунт занят и скрыт из каталога.
LOCK_STATUSES = ("pending_payment", "paid", "delivered", "disputed")
# Оплаченные и не возвращённые.
PAID_STATUSES = ("paid", "delivered", "completed", "disputed")
OPEN_PAID_STATUSES = ("paid", "delivered", "disputed")

CATEGORY_LABELS = {
    "social": "Соцсети",
    "messenger": "Мессенджеры",
    "finance": "Финансы",
    "media": "Медиа",
    "utilities": "Утилиты",
    "games": "Игры",
}

PRIOR_WEIGHT = 5
PRIOR_RATING = 4.0


def new_id(prefix: str) -> str:
    return f"{prefix}_{secrets.token_hex(8)}"


def placeholders(items: Iterable[Any]) -> str:
    return ",".join("?" for _ in items)


# ── пользователи ────────────────────────────────────────────────────────────

def upsert_user(conn: sqlite3.Connection, user: TelegramUser, now: datetime) -> sqlite3.Row:
    ts = iso(now)
    conn.execute(
        """
        INSERT INTO users (id, first_name, last_name, username, photo_url, language_code, created_at, last_seen_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            first_name=excluded.first_name, last_name=excluded.last_name, username=excluded.username,
            photo_url=excluded.photo_url, language_code=excluded.language_code, last_seen_at=excluded.last_seen_at
        """,
        (user.id, user.first_name, user.last_name, user.username, user.photo_url, user.language_code, ts, ts),
    )
    return conn.execute("SELECT * FROM users WHERE id = ?", (user.id,)).fetchone()


def get_user(conn: sqlite3.Connection, user_id: int) -> sqlite3.Row | None:
    return conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()


def user_json(row: sqlite3.Row) -> dict[str, Any]:
    out: dict[str, Any] = {"id": row["id"], "first_name": row["first_name"]}
    for name in ("last_name", "username", "photo_url", "language_code"):
        if row[name]:
            out[name] = row[name]
    return out


def actor_label(row: sqlite3.Row | None) -> str:
    if row is None:
        return "система"
    if row["username"]:
        return f"@{row['username']}"
    name = row["first_name"] + (f" {row['last_name']}" if row["last_name"] else "")
    return f"{name} ({row['id']})"


def roles_for(user_id: int, seller: sqlite3.Row | None, admin_ids: frozenset[int]) -> list[str]:
    roles = ["buyer"]
    if seller is not None and seller["status"] in ("approved", "suspended"):
        roles.append("seller")
    if user_id in admin_ids:
        roles.append("admin")
    return roles


# ── продавцы ────────────────────────────────────────────────────────────────

def get_seller_by_user(conn: sqlite3.Connection, user_id: int) -> sqlite3.Row | None:
    return conn.execute("SELECT * FROM sellers WHERE user_id = ?", (user_id,)).fetchone()


def get_seller(conn: sqlite3.Connection, seller_id: str) -> sqlite3.Row | None:
    return conn.execute("SELECT * FROM sellers WHERE id = ?", (seller_id,)).fetchone()


def seller_stats(conn: sqlite3.Connection, seller_ids: Iterable[str] | None = None) -> dict[str, tuple[int, int]]:
    """seller_id → (completed, bad), где bad = disputed + refunded."""
    sql = """
        SELECT seller_id,
               SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
               SUM(CASE WHEN status IN ('disputed', 'refunded') THEN 1 ELSE 0 END) AS bad
        FROM orders
    """
    params: list[Any] = []
    if seller_ids is not None:
        ids = list(dict.fromkeys(seller_ids))
        if not ids:
            return {}
        sql += f" WHERE seller_id IN ({placeholders(ids)})"
        params = ids
    sql += " GROUP BY seller_id"
    return {r["seller_id"]: (r["completed"] or 0, r["bad"] or 0) for r in conn.execute(sql, params)}


def compute_rating(completed: int, bad: int) -> float:
    value = (5 * completed + 1 * bad + PRIOR_RATING * PRIOR_WEIGHT) / (completed + bad + PRIOR_WEIGHT)
    return round(value + 1e-9, 1)


def seller_public(row: sqlite3.Row, stats: dict[str, tuple[int, int]]) -> dict[str, Any]:
    completed, bad = stats.get(row["id"], (0, 0))
    rating = compute_rating(completed, bad)
    return {
        "id": row["id"],
        "display_name": row["display_name"],
        "rating": rating,
        "sales": completed,
        "joined_at": row["approved_at"] or row["submitted_at"],
        "verified": row["status"] == "approved" and completed >= 10 and rating >= 4.5,
    }


def seller_application_json(row: sqlite3.Row) -> dict[str, Any]:
    out: dict[str, Any] = {
        "status": row["status"],
        "display_name": row["display_name"],
        "about": row["about"],
        "contact": row["contact"],
        "submitted_at": row["submitted_at"],
    }
    if row["note"]:
        out["note"] = row["note"]
    return out


# ── приложения и предложения ────────────────────────────────────────────────

def get_app(conn: sqlite3.Connection, app_id: str) -> sqlite3.Row | None:
    return conn.execute("SELECT * FROM apps WHERE id = ?", (app_id,)).fetchone()


_LOCK_SQL = f"""SELECT 1 FROM orders lo WHERE lo.account_id = a.id
                AND lo.status IN ({",".join(repr(s) for s in LOCK_STATUSES)})"""

AVAILABLE_OFFERS_SQL = f"""
    SELECT aa.id AS id, aa.app_id AS app_id, aa.price AS price, a.storefront AS storefront,
           a.id AS account_id, a.seller_id AS seller_id
    FROM account_apps aa
    JOIN apple_accounts a ON a.id = aa.account_id
    JOIN sellers s ON s.id = a.seller_id
    JOIN users u ON u.id = s.user_id
    JOIN apps ap ON ap.id = aa.app_id
    WHERE aa.selling = 1 AND aa.price IS NOT NULL AND aa.present = 1
      AND a.deleted = 0 AND a.enabled = 1 AND a.login_state = 'ok'
      AND s.status = 'approved' AND u.banned = 0 AND ap.hidden = 0
      AND NOT EXISTS ({_LOCK_SQL})
"""


def available_offers(conn: sqlite3.Connection, *, app_id: str | None = None, seller_id: str | None = None,
                     offer_id: str | None = None) -> list[sqlite3.Row]:
    """Предложения, которые видит покупатель: свободные аккаунты одобренных продавцов."""
    sql, params = AVAILABLE_OFFERS_SQL, []
    if app_id is not None:
        sql += " AND aa.app_id = ?"
        params.append(app_id)
    if seller_id is not None:
        sql += " AND a.seller_id = ?"
        params.append(seller_id)
    if offer_id is not None:
        sql += " AND aa.id = ?"
        params.append(offer_id)
    return conn.execute(sql + " ORDER BY aa.price, aa.id", params).fetchall()


def app_sales(conn: sqlite3.Connection) -> dict[str, int]:
    rows = conn.execute("SELECT app_id, COUNT(*) AS n FROM orders WHERE status = 'completed' GROUP BY app_id")
    return {r["app_id"]: r["n"] for r in rows}


def approved_sellers(conn: sqlite3.Connection) -> dict[str, sqlite3.Row]:
    return {r["id"]: r for r in conn.execute("SELECT * FROM sellers WHERE status = 'approved'")}


def catalog_items(conn: sqlite3.Connection, include_hidden: bool, seller_id: str | None = None
                  ) -> list[dict[str, Any]]:
    """Приложения каталога в форме CatalogApp. С seller_id — только приложения этого продавца."""
    apps = conn.execute(
        "SELECT * FROM apps" + ("" if include_hidden else " WHERE hidden = 0") + " ORDER BY created_at, id"
    ).fetchall()
    offers = available_offers(conn, seller_id=seller_id)
    sellers = approved_sellers(conn)
    stats = seller_stats(conn, sellers.keys())
    sales = app_sales(conn)
    by_app: dict[str, list[tuple[int, float]]] = {}
    for offer in offers:
        seller = sellers.get(offer["seller_id"])
        if seller is None:
            continue
        rating = seller_public(seller, stats)["rating"]
        by_app.setdefault(offer["app_id"], []).append((offer["price"], rating))
    items = []
    for app in apps:
        entries = by_app.get(app["id"], [])
        if seller_id is not None and not entries:
            continue
        item = app_json(app, include_hidden)
        item.update(
            offers_count=len(entries),
            min_price=min((p for p, _ in entries), default=None),
            best_rating=max((r for _, r in entries), default=None),
            total_sales=sales.get(app["id"], 0),
        )
        items.append(item)
    return items


def seller_summaries(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    """Лента продавцов: только у кого сейчас есть свободные предложения."""
    offers = available_offers(conn)
    sellers = approved_sellers(conn)
    stats = seller_stats(conn, sellers.keys())
    apps: dict[str, set[str]] = {}
    prices: dict[str, int] = {}
    for offer in offers:
        apps.setdefault(offer["seller_id"], set()).add(offer["app_id"])
        prices[offer["seller_id"]] = min(prices.get(offer["seller_id"], offer["price"]), offer["price"])
    out = []
    for sid, app_ids in apps.items():
        if sid not in sellers:
            continue
        item = seller_public(sellers[sid], stats)
        item.update(apps=len(app_ids), min_price=prices.get(sid))
        out.append(item)
    out.sort(key=lambda s: (-s["sales"], -s["rating"], s["display_name"]))
    return out


def app_json(row: sqlite3.Row, include_hidden: bool = False) -> dict[str, Any]:
    out: dict[str, Any] = {
        "id": row["id"],
        "title": row["title"],
        "bundle_id": row["bundle_id"],
        "app_store_id": row["app_store_id"],
        "developer": row["developer"],
        "category": row["category"],
        "color": row["color"],
    }
    if row["icon_url"]:
        out["icon_url"] = row["icon_url"]
    if include_hidden:
        out["hidden"] = bool(row["hidden"])
    return out


def app_pick(row: sqlite3.Row, fields: tuple[str, ...]) -> dict[str, Any]:
    full = app_json(row)
    return {k: full[k] for k in fields if k in full}


ORDER_APP_FIELDS = ("id", "title", "app_store_id", "bundle_id", "color", "icon_url", "developer")


def mask_apple_id(apple_id: str) -> str:
    local, _, domain = apple_id.partition("@")
    visible = local[:2] if len(local) > 2 else local[:1]
    return f"{visible}***@{domain}"


def version_tuple(value: str) -> tuple[int, ...]:
    parts = [int(p) for p in value.split(".") if p.isdigit()]
    return tuple((parts + [0, 0, 0])[:3])


# ── аккаунты Apple ID ───────────────────────────────────────────────────────

def account_locks(conn: sqlite3.Connection, account_ids: Iterable[str] | None = None) -> dict[str, sqlite3.Row]:
    """account_id → активный заказ (занятость)."""
    sql = (f"SELECT account_id, status, pay_until, access_until FROM orders "
           f"WHERE status IN ({placeholders(LOCK_STATUSES)})")
    params: list[Any] = list(LOCK_STATUSES)
    if account_ids is not None:
        ids = list(account_ids)
        if not ids:
            return {}
        sql += f" AND account_id IN ({placeholders(ids)})"
        params += ids
    return {r["account_id"]: r for r in conn.execute(sql, params)}


def account_status(row: sqlite3.Row, lock: sqlite3.Row | None) -> str:
    if row["login_state"] == "needs_code":
        return "needs_code"
    if row["login_state"] == "failed":
        return "login_failed"
    if lock is not None:
        return "busy"
    if not row["enabled"]:
        return "disabled"
    return "active"


def accounts_json(conn: sqlite3.Connection, rows: list[sqlite3.Row]) -> list[dict[str, Any]]:
    if not rows:
        return []
    ids = [r["id"] for r in rows]
    ph = placeholders(ids)
    locks = account_locks(conn, ids)
    totals = {r["account_id"]: (r["total"], r["selling"]) for r in conn.execute(
        f"SELECT account_id, COUNT(*) AS total, SUM(CASE WHEN selling = 1 THEN 1 ELSE 0 END) AS selling "
        f"FROM account_apps WHERE present = 1 AND account_id IN ({ph}) GROUP BY account_id", ids)}
    sales = {r["account_id"]: r["n"] for r in conn.execute(
        f"SELECT account_id, COUNT(*) AS n FROM orders WHERE status = 'completed' AND account_id IN ({ph}) "
        f"GROUP BY account_id", ids)}
    out = []
    for r in rows:
        lock = locks.get(r["id"])
        total, selling = totals.get(r["id"], (0, 0))
        item: dict[str, Any] = {
            "id": r["id"],
            "apple_id_masked": r["apple_id_masked"],
            "storefront": r["storefront"],
            "status": account_status(r, lock),
            "apps_total": total or 0,
            "apps_selling": selling or 0,
            "sales": sales.get(r["id"], 0),
            "created_at": r["created_at"],
        }
        if r["name"]:
            item["name"] = r["name"]
        if lock is not None:
            until = lock["pay_until"] if lock["status"] == "pending_payment" else lock["access_until"]
            if until and lock["status"] != "disputed":
                item["busy_until"] = until
        if r["last_sync_at"]:
            item["last_sync_at"] = r["last_sync_at"]
        if r["login_state"] == "failed" and r["error"]:
            item["error"] = r["error"]
        out.append(item)
    return out


def account_apps_json(conn: sqlite3.Connection, rows: list[sqlite3.Row]) -> list[dict[str, Any]]:
    if not rows:
        return []
    ids = [r["id"] for r in rows]
    sales = {r["offer_id"]: r["n"] for r in conn.execute(
        f"SELECT offer_id, COUNT(*) AS n FROM orders WHERE status = 'completed' AND offer_id IN "
        f"({placeholders(ids)}) GROUP BY offer_id", ids)}
    out = []
    for r in rows:
        item: dict[str, Any] = {
            "app_store_id": r["app_store_id"],
            "bundle_id": r["bundle_id"],
            "title": r["title"],
            "developer": r["developer"],
            "selling": bool(r["selling"]),
            "price": r["price"],
            "sales": sales.get(r["id"], 0),
        }
        if r["icon_url"]:
            item["icon_url"] = r["icon_url"]
        if r["version"]:
            item["version"] = r["version"]
        if r["app_id"]:
            item["catalog_app_id"] = r["app_id"]
        out.append(item)
    return out


def twofa_counts(conn: sqlite3.Connection, order_ids: list[str]) -> dict[str, int]:
    if not order_ids:
        return {}
    rows = conn.execute(
        f"SELECT order_id, COUNT(*) AS n FROM twofa_requests WHERE order_id IN ({placeholders(order_ids)}) GROUP BY order_id",
        order_ids,
    )
    return {r["order_id"]: r["n"] for r in rows}


def orders_json(conn: sqlite3.Connection, rows: list[sqlite3.Row], max_twofa: int) -> list[dict[str, Any]]:
    if not rows:
        return []
    app_ids = list({r["app_id"] for r in rows})
    seller_ids = list({r["seller_id"] for r in rows})
    apps = {r["id"]: r for r in conn.execute(f"SELECT * FROM apps WHERE id IN ({placeholders(app_ids)})", app_ids)}
    sellers = {r["id"]: r for r in conn.execute(f"SELECT * FROM sellers WHERE id IN ({placeholders(seller_ids)})", seller_ids)}
    stats = seller_stats(conn, seller_ids)
    counts = twofa_counts(conn, [r["id"] for r in rows])
    out = []
    for row in rows:
        item: dict[str, Any] = {
            "id": row["id"],
            "status": row["status"],
            "app": app_pick(apps[row["app_id"]], ORDER_APP_FIELDS),
            "seller": seller_public(sellers[row["seller_id"]], stats),
            "price": row["price"],
            "currency": row["currency"],
            "storefront": row["storefront"],
            "device": {"model": row["device_model"], "ios": row["device_ios"]},
            "created_at": row["created_at"],
            "revealed": bool(row["revealed"]),
            "twofa_requests_left": max(0, max_twofa - counts.get(row["id"], 0)),
        }
        if row["status"] == "pending_payment":
            item["pay_until"] = row["pay_until"]
        if row["paid_at"]:
            item["paid_at"] = row["paid_at"]
        if row["access_until"]:
            item["access_until"] = row["access_until"]
        if row["dispute_reason"]:
            item["dispute_reason"] = row["dispute_reason"]
        out.append(item)
    return out


def order_json(conn: sqlite3.Connection, row: sqlite3.Row, max_twofa: int) -> dict[str, Any]:
    return orders_json(conn, [row], max_twofa)[0]


def buyer_label(cipher: Cipher, buyer_id: int) -> str:
    return f"Покупатель #{cipher.pseudonym('buyer', buyer_id)}"


def net_amount(price: int, commission_percent: int) -> int:
    """Сумма продавцу: цена минус комиссия (комиссия округляется вниз)."""
    return price - (price * commission_percent) // 100


# ── 2FA ─────────────────────────────────────────────────────────────────────

def twofa_json(row: sqlite3.Row, now: datetime, *, code: str | None = None, app_title: str | None = None,
               buyer: str | None = None, account_masked: str | None = None) -> dict[str, Any]:
    status = row["status"]
    if status != "expired" and iso(now) >= row["expires_at"]:
        status = "expired"
    out: dict[str, Any] = {
        "id": row["id"],
        "order_id": row["order_id"],
        "status": status,
        "created_at": row["created_at"],
        "expires_at": row["expires_at"],
    }
    if row["answered_at"]:
        out["answered_at"] = row["answered_at"]
    if code is not None and status == "answered":
        out["code"] = code
    if app_title is not None:
        out["app_title"] = app_title
    if account_masked is not None:
        out["account_masked"] = account_masked
    if buyer is not None:
        out["buyer_label"] = buyer
    return out


# ── данные Apple ID ─────────────────────────────────────────────────────────

def encrypt_credentials(cipher: Cipher, account_id: str, apple_id: str, password: str) -> bytes:
    payload = json.dumps({"apple_id": apple_id, "password": password}, ensure_ascii=False)
    return cipher.encrypt(payload, associated_data=account_id)


def decrypt_credentials(cipher: Cipher, account_id: str, blob: bytes) -> tuple[str, str]:
    data = json.loads(cipher.decrypt(blob, associated_data=account_id))
    return data["apple_id"], data["password"]
