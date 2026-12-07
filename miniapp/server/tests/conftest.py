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
from signum_market.ipatool import FakeDriver  # noqa: E402
from signum_market.seed import fake_purchases  # noqa: E402
from signum_market.telegram_api import TelegramAPI, TelegramError  # noqa: E402
from signum_market.timeutil import Clock  # noqa: E402
from signum_market.yookassa import YooKassa, YooKassaError  # noqa: E402

BOT_TOKEN = "123456789:TEST-signum-market-token"
ADMIN_ID = 1000
SELLER_ID = 2000
BUYER_ID = 3000
OTHER_BUYER_ID = 3001
WEBHOOK_SECRET = "test-webhook-secret"
YOOKASSA_IP = "185.71.76.10"
DEVICE = {"model": "iPhone 15", "ios": "18.1"}
VK_STORE_ID = "564177498"
TBANK_STORE_ID = "488573820"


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
        # Без пауз очереди отправки (сама очередь проверяется в test_notifications).
        self.per_chat_interval = 0.0
        self.global_interval = 0.0

    async def call(self, method: str, payload: dict[str, Any]) -> Any:
        self.calls.append((method, payload))
        if method in self.fail:
            raise TelegramError(method, "Bad Request: test failure", 400)
        if method == "createInvoiceLink":
            return f"https://t.me/$invoice-{payload['payload']}"
        if method == "getMe":
            return {"id": 1, "username": "signum_test_bot"}
        return True

    def by_method(self, method: str) -> list[dict[str, Any]]:
        return [p for m, p in self.calls if m == method]

    def messages_to(self, chat_id: int) -> list[dict[str, Any]]:
        return [p for p in self.by_method("sendMessage") if p["chat_id"] == chat_id]


class FakeYooKassa(YooKassa):
    """Имитация API ЮKassa: платежи живут в памяти, статус меняет тест."""

    def __init__(self) -> None:
        super().__init__("shop-1", "secret-key")
        self.payments: dict[str, dict[str, Any]] = {}
        self.refunds: list[dict[str, Any]] = []
        self.requests: list[tuple[str, str, dict[str, Any] | None, str | None]] = []
        self.fail = False

    async def request(self, method: str, path: str, *, json: dict[str, Any] | None = None,
                      idempotence_key: str | None = None) -> dict[str, Any]:
        self.requests.append((method, path, json, idempotence_key))
        if self.fail:
            raise YooKassaError("test failure")
        if method == "POST" and path == "/payments":
            pid = f"yk-{len(self.payments) + 1:04d}"
            self.payments[pid] = {
                "id": pid, "status": "pending", "paid": False, "amount": dict(json["amount"]),
                "metadata": dict(json["metadata"]),
                "confirmation": {"type": "redirect", "confirmation_url": f"https://yoomoney.ru/checkout/{pid}"},
            }
            return self.payments[pid]
        if method == "GET" and path.startswith("/payments/"):
            return self.payments[path.rsplit("/", 1)[1]]
        if method == "POST" and path == "/refunds":
            self.refunds.append(json)
            return {"id": "rf-1", "status": "succeeded"}
        raise AssertionError((method, path))

    def succeed(self, payment_id: str, **changes: Any) -> None:
        self.payments[payment_id].update(status="succeeded", paid=True, **changes)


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
        trust_proxy=True,
        payments="yookassa",
        bot_username="signum_test_bot",
        yookassa_shop_id="shop-1",
        yookassa_secret_key="secret-key",
        ipatool_driver="fake",
        ipatool_home=str(tmp_path / "accounts"),
    )
    return replace(cfg, **overrides)


@dataclass
class Env:
    client: Any
    ctx: Context
    tg: FakeTelegram
    yk: FakeYooKassa
    driver: FakeDriver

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

    async def add_account(self, seller_user: int = SELLER_ID, apple_id: str = "seller.mail@icloud.com",
                          password: str = "S3cret-Pass!") -> dict[str, Any]:
        login = await self.ok("POST", "/seller/accounts", seller_user,
                              json_body={"apple_id": apple_id, "password": password})
        assert login["needs_code"] is True and login["account"]["status"] == "needs_code"
        return await self.ok("POST", f"/seller/accounts/{login['account']['id']}/code", seller_user,
                             json_body={"code": "123456"})

    async def sell(self, account_id: str, store_id: str = VK_STORE_ID, price: int = 150,
                   seller_user: int = SELLER_ID) -> dict[str, Any]:
        return await self.ok("PUT", f"/seller/accounts/{account_id}/apps/{store_id}", seller_user,
                             json_body={"selling": True, "price": price})

    def offer_id(self, account_id: str, store_id: str = VK_STORE_ID) -> str:
        return self.db("SELECT id FROM account_apps WHERE account_id = ? AND app_store_id = ?",
                       (account_id, store_id))[0][0]

    async def make_offer(self, seller_user: int = SELLER_ID, *, store_id: str = VK_STORE_ID, price: int = 150,
                         apple_id: str = "seller.mail@icloud.com", password: str = "S3cret-Pass!"
                         ) -> dict[str, Any]:
        from signum_market.routes.seller import apple_id_hash

        rows = self.db("SELECT id FROM apple_accounts WHERE apple_id_hash = ? AND deleted = 0",
                       (apple_id_hash(self.ctx, apple_id),))
        account_id = rows[0][0] if rows else (await self.add_account(seller_user, apple_id, password))["id"]
        await self.sell(account_id, store_id, price, seller_user)
        return {"id": self.offer_id(account_id, store_id), "account_id": account_id}

    async def create_order(self, offer_id: str, buyer: int = BUYER_ID, device: dict | None = None
                           ) -> dict[str, Any]:
        return await self.ok("POST", "/orders", buyer, json_body={"offer_id": offer_id, "device": device or DEVICE})

    async def paid_order(self, buyer: int = BUYER_ID, **offer_kw: Any) -> tuple[dict[str, Any], dict[str, Any]]:
        offer = await self.make_offer(**offer_kw)
        created = await self.create_order(offer["id"], buyer)
        order = await self.ok("POST", f"/dev/orders/{created['order']['id']}/mark-paid", buyer)
        return offer, order

    async def yookassa_webhook(self, payment_id: str, event: str = "payment.succeeded",
                               ip: str = YOOKASSA_IP, body: dict | None = None) -> Any:
        payload = body or {"type": "notification", "event": event,
                           "object": {"id": payment_id, "status": "succeeded", "paid": True,
                                      "amount": {"value": "1.00", "currency": "RUB"}}}
        resp = await self.client.post("/api/v1/pay/yookassa/webhook", json=payload, headers={"X-Forwarded-For": ip})
        await resp.read()
        await self.ctx.drain()
        return resp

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
        tg, yk, driver = FakeTelegram(), FakeYooKassa(), FakeDriver(catalog=fake_purchases())
        app = create_app(cfg, telegram=tg, clock=Clock(), yookassa=yk, driver=driver)
        client = await aiohttp_client(app)
        return Env(client=client, ctx=app[CTX], tg=tg, yk=yk, driver=driver)
    return factory


@pytest.fixture
async def env(make_env) -> Env:
    return await make_env()


@pytest.fixture
async def market(env: Env) -> Env:
    """Окружение с одобренным продавцом."""
    await env.make_seller()
    return env

@pytest.fixture(autouse=True)
def test_install_broker(monkeypatch):
    monkeypatch.setenv("SIGNUM_INSTALL_ORIGIN", "https://install.example.invalid")
    monkeypatch.setenv("SIGNUM_INSTALL_KEY", "x" * 43)

    async def issue(order):
        assert set(order) == {"id", "offer_id", "app_id", "access_until"}
        return "https://install.example.invalid/install#" + "a" * 43

    monkeypatch.setattr("signum_market.routes.buyer.issue_install_link", issue)
