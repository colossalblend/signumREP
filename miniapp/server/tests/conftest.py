from __future__ import annotations

import json
import os
import sys
import time
import uuid
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from signum_market.app import create_app  # noqa: E402
from signum_market.auth import sign_init_data  # noqa: E402
from signum_market.config import Config  # noqa: E402
from signum_market.context import CTX, Context  # noqa: E402
from signum_market.telegram_api import TelegramAPI, TelegramError  # noqa: E402
from signum_market.timeutil import Clock  # noqa: E402

BOT_TOKEN = "123456789:TEST-signum-market-token"
ADMIN_ID = 1000
SELLER_ID = 2000
BUYER_ID = 3000
OTHER_BUYER_ID = 3001
WEBHOOK_SECRET = "test-webhook-secret"


def make_init_data(user_id: int, *, auth_date: int | None = None, token: str = BOT_TOKEN,
                   first_name: str = "Тест", extra: dict[str, str] | None = None) -> str:
    fields = {
        "query_id": "AAHtest",
        "user": json.dumps({"id": user_id, "first_name": first_name, "username": f"u{user_id}",
                            "language_code": "ru"}, ensure_ascii=False, separators=(",", ":")),
        "auth_date": str(int(time.time()) if auth_date is None else auth_date),
    }
    fields.update(extra or {})
    return sign_init_data(fields, token)


class FakeTelegram(TelegramAPI):
    def __init__(self) -> None:
        super().__init__("123456789:fake", "https://market.example")
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.fail: set[str] = set()

    async def call(self, method: str, payload: dict[str, Any]) -> Any:
        self.calls.append((method, payload))
        if method in self.fail:
            raise TelegramError(method, "Bad Request: test failure", 400)
        if method == "createInvoiceLink":
            return f"https://t.me/$invoice-{payload['payload']}"
        return True

    def by_method(self, method: str) -> list[dict[str, Any]]:
        return [p for m, p in self.calls if m == method]


def base_config(tmp_path: Path, **overrides: Any) -> Config:
    cfg = Config(
        bot_token=BOT_TOKEN,
        data_key=os.urandom(32),
        db_path=str(tmp_path / "test.db"),
        admin_ids=frozenset({ADMIN_ID}),
        webhook_secret=WEBHOOK_SECRET,
        public_url="https://market.example",
        dev=True,
        allowed_origin="https://market.example",
        static_dir=str(tmp_path / "static"),
        run_background_tasks=False,
    )
    return replace(cfg, **overrides)


@dataclass
class Env:
    client: Any
    ctx: Context
    tg: FakeTelegram

    @property
    def clock(self) -> Clock:
        return self.ctx.clock

    async def req(self, method: str, path: str, user: int | None = BUYER_ID, *, json_body: Any = None,
                  headers: dict[str, str] | None = None, idem: bool = True) -> Any:
        h = dict(headers or {})
        if user is not None:
            h.setdefault("Authorization", f"tma {make_init_data(user, auth_date=int(self.clock.now().timestamp()))}")
        if idem and method in ("POST", "PATCH", "DELETE"):
            h.setdefault("X-Idempotency-Key", str(uuid.uuid4()))
        kwargs: dict[str, Any] = {"headers": h}
        if json_body is not None:
            kwargs["json"] = json_body
        resp = await self.client.request(method, "/api/v1" + path, **kwargs)
        await resp.read()
        await self.ctx.drain()
        return resp

    async def ok(self, method: str, path: str, user: int | None = BUYER_ID, **kw: Any) -> Any:
        resp = await self.req(method, path, user, **kw)
        body = await resp.json()
        assert resp.status == 200, (resp.status, body)
        return body

    async def make_seller(self, user_id: int = SELLER_ID, name: str = "Продавец") -> str:
        await self.ok("POST", "/seller/apply", user_id,
                      json_body={"display_name": name, "about": "Тестовый продавец", "contact": "@seller"})
        me = await self.ok("GET", "/me", user_id)
        await self.ok("POST", f"/admin/sellers/{me['seller_id']}/approve", ADMIN_ID, json_body={})
        return me["seller_id"]

    async def make_offer(self, seller_user: int = SELLER_ID, *, app_id: str = "vk", price: int = 150,
                         slots: int = 5, storefront: str = "US", apple_id: str = "seller.mail@icloud.com",
                         password: str = "S3cret-Pass!") -> dict[str, Any]:
        return await self.ok("POST", "/seller/offers", seller_user, json_body={
            "app_id": app_id, "price_stars": price, "storefront": storefront,
            "apple_id": apple_id, "apple_password": password, "slots": slots,
        })

    async def create_order(self, offer_id: str, buyer: int = BUYER_ID) -> dict[str, Any]:
        return await self.ok("POST", "/orders", buyer, json_body={"offer_id": offer_id})

    async def paid_order(self, buyer: int = BUYER_ID, **offer_kw: Any) -> tuple[dict[str, Any], dict[str, Any]]:
        offer = await self.make_offer(**offer_kw)
        created = await self.create_order(offer["id"], buyer)
        order = await self.ok("POST", f"/dev/orders/{created['order']['id']}/mark-paid", buyer)
        return offer, order

    async def webhook(self, update: dict[str, Any], secret: str | None = WEBHOOK_SECRET) -> Any:
        headers = {"X-Telegram-Bot-Api-Secret-Token": secret} if secret is not None else {}
        resp = await self.client.post("/api/v1/tg/webhook", json=update, headers=headers)
        await resp.read()
        await self.ctx.drain()
        return resp

    def db(self, sql: str, params: tuple = ()) -> list[Any]:
        import sqlite3

        conn = sqlite3.connect(self.ctx.cfg.db_path)
        conn.row_factory = sqlite3.Row
        try:
            return conn.execute(sql, params).fetchall()
        finally:
            conn.close()


@pytest.fixture
def make_env(aiohttp_client, tmp_path):
    async def factory(**overrides: Any) -> Env:
        cfg = base_config(tmp_path, **overrides)
        tg = FakeTelegram()
        app = create_app(cfg, telegram=tg, clock=Clock())
        client = await aiohttp_client(app)
        return Env(client=client, ctx=app[CTX], tg=tg)
    return factory


@pytest.fixture
async def env(make_env) -> Env:
    return await make_env()


@pytest.fixture
async def market(env: Env) -> Env:
    """Окружение с одобренным продавцом."""
    await env.make_seller()
    return env
