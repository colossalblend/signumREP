"""Общие эндпоинты: /me, /me/device, /devices, /catalog, /apps/{id}."""

from __future__ import annotations

import sqlite3
from typing import Any

from aiohttp import web

from .. import devices, repo
from ..context import Context, allow_banned, ctx, current_user, json_response, path_id, read_json
from ..errors import not_found, validation
from ..schemas import ID_RE, DeviceBody

routes = web.RouteTableDef()

SORTS = {"popular", "price_asc", "price_desc", "rating"}


def me_json(c: Context, user: sqlite3.Row, seller: sqlite3.Row | None) -> dict[str, Any]:
    data: dict[str, Any] = {
        "user": repo.user_json(user),
        "roles": repo.roles_for(user["id"], seller, c.cfg.admin_ids),
        "banned": bool(user["banned"]),
        "seller_status": seller["status"] if seller is not None else "none",
        "currency": c.cfg.currency,
        "bot_username": c.bot_username,
    }
    if seller is not None:
        data["seller_id"] = seller["id"]
    if user["device_model"] and user["device_ios"]:
        data["device"] = {"model": user["device_model"], "ios": user["device_ios"]}
    return data


@routes.get("/me")
@allow_banned
async def get_me(request: web.Request) -> web.Response:
    return json_response(me_json(ctx(request), current_user(request), request.get("sm_seller")))


@routes.put("/me/device")
async def put_device(request: web.Request) -> web.Response:
    c = ctx(request)
    user = current_user(request)
    body = await read_json(request, DeviceBody)

    def save(conn: sqlite3.Connection) -> sqlite3.Row:
        conn.execute("UPDATE users SET device_model = ?, device_ios = ? WHERE id = ?",
                     (body.model, body.ios, user["id"]))
        return repo.get_user(conn, user["id"])

    updated = await c.db.tx(save)
    return json_response(me_json(c, updated, request.get("sm_seller")))


@routes.get("/devices")
async def get_devices(request: web.Request) -> web.Response:
    current_user(request)
    return json_response(devices.catalog())


@routes.get("/catalog")
async def get_catalog(request: web.Request) -> web.Response:
    c = ctx(request)
    query = request.query.get("query", "").strip()[:100].casefold()
    category = request.query.get("category", "all").strip() or "all"
    sort = request.query.get("sort", "popular").strip() or "popular"
    seller = request.query.get("seller", "").strip() or None
    if sort not in SORTS:
        raise validation("Неизвестная сортировка")
    if category != "all" and category not in repo.CATEGORY_LABELS:
        raise validation("Неизвестная категория")
    if seller is not None and not ID_RE.match(seller):
        raise validation("Неизвестный продавец")

    def load(conn: sqlite3.Connection) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        return repo.catalog_items(conn, False, seller), repo.seller_summaries(conn)

    items, sellers = await c.db.tx(load)

    def matches(item: dict[str, Any]) -> bool:
        if not query:
            return True
        return any(query in str(item[f]).casefold() for f in ("title", "developer", "bundle_id", "app_store_id"))

    found = [i for i in items if matches(i)]
    counts: dict[str, int] = {}
    for item in found:
        counts[item["category"]] = counts.get(item["category"], 0) + 1
    categories = [{"id": "all", "label": "Все", "count": len(found)}]
    categories += [{"id": cid, "label": label, "count": counts[cid]}
                   for cid, label in repo.CATEGORY_LABELS.items() if counts.get(cid)]
    if category != "all":
        found = [i for i in found if i["category"] == category]
    return json_response({"items": sort_catalog(found, sort), "sellers": sellers, "categories": categories})


def sort_catalog(items: list[dict[str, Any]], sort: str) -> list[dict[str, Any]]:
    """Приложения без свободных предложений всегда в конце."""
    def empty(i: dict[str, Any]) -> int:
        return 0 if i["offers_count"] else 1

    if sort == "price_asc":
        key = lambda i: (empty(i), i["min_price"] or 0, i["title"])  # noqa: E731
    elif sort == "price_desc":
        key = lambda i: (empty(i), -(i["min_price"] or 0), i["title"])  # noqa: E731
    elif sort == "rating":
        key = lambda i: (empty(i), -(i["best_rating"] or 0), -i["total_sales"], i["title"])  # noqa: E731
    else:
        key = lambda i: (empty(i), -i["total_sales"], -i["offers_count"], i["title"])  # noqa: E731
    return sorted(items, key=key)


def app_detail(conn: sqlite3.Connection, app_id: str) -> dict[str, Any] | None:
    app = repo.get_app(conn, app_id)
    if app is None or app["hidden"]:
        return None
    item = next(i for i in repo.catalog_items(conn, False) if i["id"] == app_id)
    offers = repo.available_offers(conn, app_id=app_id)
    sellers = repo.approved_sellers(conn)
    stats = repo.seller_stats(conn, sellers.keys())
    item.update(description=app["description"], min_ios=app["min_ios"], offers=[{
        "id": o["id"],
        "app_id": o["app_id"],
        "seller": repo.seller_public(sellers[o["seller_id"]], stats),
        "price": o["price"],
        "storefront": o["storefront"],
    } for o in offers if o["seller_id"] in sellers])
    return item


@routes.get("/apps/{id}")
async def get_app(request: web.Request) -> web.Response:
    c = ctx(request)
    detail = await c.db.tx(app_detail, path_id(request))
    if detail is None:
        raise not_found("Приложение не найдено")
    return json_response(detail)
