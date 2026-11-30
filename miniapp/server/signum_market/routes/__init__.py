"""Регистрация маршрутов API под префиксом /api/v1."""

from __future__ import annotations

from aiohttp import web

from ..config import Config
from . import admin, buyer, dev, payouts, public, seller, webhook

PREFIX = "/api/v1"


def setup_routes(app: web.Application, cfg: Config) -> None:
    tables = [public.routes, buyer.routes, seller.routes, payouts.routes, admin.routes, webhook.routes]
    if cfg.dev:
        tables.append(dev.routes)
    for table in tables:
        for route in table:
            assert isinstance(route, web.RouteDef)
            app.router.add_route(route.method, PREFIX + route.path, route.handler, **route.kwargs)
