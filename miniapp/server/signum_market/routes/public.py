"""Общие эндпоинты: /me, /catalog, /apps/{id}."""

from __future__ import annotations

import sqlite3
from typing import Any

from aiohttp import web

from .. import repo
from ..context import allow_banned, ctx, current_user, json_response, path_id
from ..errors import not_found, validation

routes = web.RouteTableDef()

SORTS = {"popular", "price_asc", "price_desc", "rating"}


@routes.get("/me")
@allow_banned
async def get_me(request: web.Request) -> web.Response:
    c = ctx(request)
    user = current_user(request)
    seller = request.get("sm_seller")
    data: dict[str, Any] = {
        "user": repo.user_json(user),
        "roles": repo.roles_for(user["id"], seller, c.cfg.admin_ids),
        "banned": bool(user["banned"]),
        "seller_status": seller["status"] if seller is not None else "none",
    }
    if seller is not None:
        data["seller_id"] = seller["id"]
    return json_response(data)


@routes.get("/catalog")
async def get_catalog(request: web.Request) -> web.Response:
    c = ctx(request)
    query = request.query.get("query", "").strip()[:100].casefold()
    category = request.query.get("category", "all").strip() or "all"
    sort = request.query.get("sort", "popular").strip() or "popular"
    if sort not in SORTS:
        raise validation("Неизвестная сортировка")
    if category != "all" and category not in repo.CATEGORY_LABELS:
        raise validation("Неизвестная категория")

    items = await c.db.tx(repo.catalog_items, False)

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
    return json_response({"items": sort_catalog(found, sort), "categories": categories})


def sort_catalog(items: list[dict[str, Any]], sort: str) -> list[dict[str, Any]]:
    """Приложения без предложений всегда в конце."""
    def has_offers(i: dict[str, Any]) -> int:
        return 0 if i["offers_count"] else 1

    if sort == "price_asc":
        key = lambda i: (has_offers(i), i["min_price_stars"] or 0, i["title"])  # noqa: E731
    elif sort == "price_desc":
        key = lambda i: (has_offers(i), -(i["min_price_stars"] or 0), i["title"])  # noqa: E731
    elif sort == "rating":
        key = lambda i: (has_offers(i), -(i["best_rating"] or 0), -i["total_sales"], i["title"])  # noqa: E731
    else:
        key = lambda i: (has_offers(i), -i["total_sales"], -i["offers_count"], i["title"])  # noqa: E731
    return sorted(items, key=key)


def app_detail(conn: sqlite3.Connection, app_id: str) -> dict[str, Any] | None:
    app = repo.get_app(conn, app_id)
    if app is None or app["hidden"]:
        return None
    item = next(i for i in repo.catalog_items(conn, False) if i["id"] == app_id)
    offers = repo.visible_offers(conn, [app_id])
    used = repo.used_slots(conn, [o["id"] for o in offers])
    sellers = {s["id"]: s for s in conn.execute(
        f"SELECT * FROM sellers WHERE id IN ({repo.placeholders(offers)})", [o["seller_id"] for o in offers])
    } if offers else {}
    stats = repo.seller_stats(conn, sellers.keys())
    out_offers = []
    for offer in offers:
        left = repo.slots_left(offer, used)
        if left <= 0:
            continue
        out_offers.append({
            "id": offer["id"],
            "app_id": offer["app_id"],
            "seller": repo.seller_public(sellers[offer["seller_id"]], stats),
            "price_stars": offer["price_stars"],
            "storefront": offer["storefront"],
            "slots_left": left,
        })
    item.update(description=app["description"], min_ios=app["min_ios"], offers=out_offers)
    return item


@routes.get("/apps/{id}")
async def get_app(request: web.Request) -> web.Response:
    c = ctx(request)
    app_id = path_id(request)
    detail = await c.db.tx(app_detail, app_id)
    if detail is None:
        raise not_found("Приложение не найдено")
    return json_response(detail)
