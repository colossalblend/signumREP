from __future__ import annotations

from dataclasses import replace

from signum_market import repo
from signum_market.config import RateLimit, RateLimits

from conftest import ADMIN_ID, BUYER_ID, DEVICE, OTHER_BUYER_ID, SELLER_ID, make_init_data


# ── роли и владение ─────────────────────────────────────────────────────────

async def test_non_seller_cannot_use_seller_api(env):
    for method, path in (("GET", "/seller/dashboard"), ("GET", "/seller/accounts"), ("GET", "/seller/orders"),
                         ("GET", "/seller/2fa"), ("POST", "/seller/accounts"), ("DELETE", "/seller/accounts/acc_x"),
                         ("POST", "/seller/accounts/acc_x/sync"), ("GET", "/seller/accounts/acc_x/apps"),
                         ("POST", "/seller/2fa/tfa_x")):
        resp = await env.req(method, path, json_body={} if method == "POST" else None)
        assert resp.status == 403, path
        assert (await resp.json())["error"]["code"] == "forbidden"


async def test_non_admin_cannot_use_admin_api(market):
    for user in (BUYER_ID, SELLER_ID):
        for method, path in (("GET", "/admin/stats"), ("GET", "/admin/sellers"), ("GET", "/admin/apps"),
                             ("GET", "/admin/orders"), ("GET", "/admin/users"), ("GET", "/admin/audit"),
                             ("POST", "/admin/apps"), ("POST", "/admin/orders/ord_x/refund"),
                             ("GET", "/admin/sellers/sel_x/accounts"),
                             ("POST", f"/admin/users/{BUYER_ID}/ban"), ("POST", "/admin/sellers/sel_x/approve")):
            resp = await market.req(method, path, user, json_body={} if method == "POST" else None)
            assert resp.status == 403, (user, path)


async def test_buyer_cannot_touch_foreign_order(market):
    _, order = await market.paid_order()
    oid = order["id"]
    for method, path in (("GET", f"/orders/{oid}"), ("POST", f"/orders/{oid}/reveal"),
                         ("POST", f"/orders/{oid}/2fa"), ("GET", f"/orders/{oid}/2fa"),
                         ("POST", f"/orders/{oid}/confirm"), ("POST", f"/dev/orders/{oid}/mark-paid"),
                         ("POST", f"/orders/{oid}/pay"), ("POST", f"/orders/{oid}/cancel")):
        resp = await market.req(method, path, OTHER_BUYER_ID)
        assert resp.status == 404, path
        assert (await resp.json())["error"]["code"] == "not_found"
    resp = await market.req("POST", f"/orders/{oid}/dispute", OTHER_BUYER_ID,
                            json_body={"reason": "Чужой заказ, проверка доступа"})
    assert resp.status == 404
    assert (await market.ok("GET", "/orders", OTHER_BUYER_ID))["items"] == []
    # Продавец тоже не видит заказ через покупательский API.
    assert (await market.req("GET", f"/orders/{oid}", SELLER_ID)).status == 404


async def test_seller_cannot_touch_foreign_account(market):
    offer = await market.make_offer()
    acc = offer["account_id"]
    await market.make_seller(4000, "Чужой")
    for method, path, body in (("PATCH", f"/seller/accounts/{acc}", {"enabled": False}),
                               ("DELETE", f"/seller/accounts/{acc}", None),
                               ("POST", f"/seller/accounts/{acc}/sync", None),
                               ("POST", f"/seller/accounts/{acc}/code", {"code": "123456"}),
                               ("POST", f"/seller/accounts/{acc}/password", {"password": "x"}),
                               ("GET", f"/seller/accounts/{acc}/apps", None),
                               ("PUT", f"/seller/accounts/{acc}/apps/564177498", {"selling": False})):
        resp = await market.req(method, path, 4000, json_body=body)
        assert resp.status == 404, path
    assert (await market.ok("GET", "/seller/accounts", 4000))["items"] == []
    assert (await market.ok("GET", "/seller/orders", 4000))["items"] == []


async def test_password_never_returned_to_seller_or_admin(market):
    offer = await market.make_offer(password="Hidden-Pass-9")
    seller_id = (await market.ok("GET", "/me", SELLER_ID))["seller_id"]
    texts = [str(await market.ok("GET", "/seller/accounts", SELLER_ID)),
             str(await market.ok("GET", f"/seller/accounts/{offer['account_id']}/apps", SELLER_ID)),
             str(await market.ok("POST", f"/seller/accounts/{offer['account_id']}/sync", SELLER_ID)),
             str(await market.ok("GET", "/apps/vk")),
             str(await market.ok("GET", "/admin/audit?limit=500", ADMIN_ID)),
             str(await market.ok("GET", f"/admin/sellers/{seller_id}/accounts", ADMIN_ID)),
             str(market.tg.calls)]
    assert all("Hidden-Pass-9" not in t and "seller.mail@icloud.com" not in t for t in texts)


# ── заголовки, CORS, тело запроса, ошибки ───────────────────────────────────

async def test_security_headers_on_api(env):
    resp = await env.req("GET", "/me")
    h = resp.headers
    assert h["X-Content-Type-Options"] == "nosniff"
    assert h["Referrer-Policy"] == "no-referrer"
    assert "max-age=" in h["Strict-Transport-Security"]
    assert "camera=()" in h["Permissions-Policy"]
    assert h["Cache-Control"] == "no-store"
    assert h["Content-Security-Policy"].startswith("default-src 'none'")
    assert resp.content_type == "application/json"


async def test_static_spa_served_with_strict_csp(env, tmp_path):
    static = tmp_path / "static"
    (static / "assets").mkdir(parents=True)
    (static / "index.html").write_text("<!doctype html><title>Signum</title>", encoding="utf-8")
    (static / "assets" / "app.js").write_text("console.log(1)", encoding="utf-8")
    for path in ("/", "/orders/abc", "/seller"):
        resp = await env.client.get(path)
        assert resp.status == 200
        assert "Signum" in await resp.text()
        csp = resp.headers["Content-Security-Policy"]
        assert "default-src 'self'" in csp
        assert "script-src 'self'" in csp  # SDK Telegram теперь локальный файл, не внешний origin
        assert "frame-ancestors https://web.telegram.org https://*.telegram.org" in csp
        assert resp.headers["X-Content-Type-Options"] == "nosniff"
    js = await env.client.get("/assets/app.js")
    assert js.status == 200 and "immutable" in js.headers["Cache-Control"]
    assert (await env.client.get("/assets/missing.js")).status == 404
    for traversal in ("/..%2Fconftest.py", "/%2e%2e/%2e%2e/tests/conftest.py", "/assets/..%2F..%2Ftest.db"):
        resp = await env.client.get(traversal)
        assert "make_init_data" not in await resp.text()
        assert resp.status in (200, 404)
    assert (await env.client.get("/.env")).status == 404
    resp = await env.client.get("/api/v1/unknown")
    assert resp.status == 404 and (await resp.json())["error"]["code"] == "not_found"


async def test_cors_only_for_allowed_origin(env):
    auth = {"Authorization": f"tma {make_init_data(BUYER_ID)}"}
    ok = await env.client.get("/api/v1/me", headers={**auth, "Origin": "https://market.example"})
    assert ok.headers["Access-Control-Allow-Origin"] == "https://market.example"
    bad = await env.client.get("/api/v1/me", headers={**auth, "Origin": "https://evil.example"})
    assert "Access-Control-Allow-Origin" not in bad.headers
    pre = await env.client.options("/api/v1/orders", headers={"Origin": "https://market.example",
                                                              "Access-Control-Request-Method": "POST"})
    assert pre.status == 204 and "X-Idempotency-Key" in pre.headers["Access-Control-Allow-Headers"]
    pre_bad = await env.client.options("/api/v1/orders", headers={"Origin": "https://evil.example"})
    assert pre_bad.status == 403


async def test_body_limit_and_json_only(env):
    auth = {"Authorization": f"tma {make_init_data(BUYER_ID)}"}
    big = await env.client.post("/api/v1/seller/apply", data=b"{" + b" " * (70 * 1024) + b"}",
                                headers={**auth, "Content-Type": "application/json"})
    assert big.status == 413 and (await big.json())["error"]["code"] == "payload_too_large"
    form = await env.client.post("/api/v1/seller/apply", data="display_name=x",
                                 headers={**auth, "Content-Type": "application/x-www-form-urlencoded"})
    assert form.status == 415
    broken = await env.client.post("/api/v1/seller/apply", data="{not json",
                                   headers={**auth, "Content-Type": "application/json"})
    assert broken.status == 400 and (await broken.json())["error"]["code"] == "bad_request"
    extra = await env.req("POST", "/seller/apply", json_body={"display_name": "Имя", "role": "admin"})
    assert extra.status == 422
    body = await extra.json()
    assert set(body) == {"error"} and set(body["error"]) == {"code", "message"}


async def test_unhandled_error_is_generic_500(env, monkeypatch):
    def boom(*_args, **_kwargs):
        raise RuntimeError("secret internal detail")

    monkeypatch.setattr(repo, "catalog_items", boom)
    resp = await env.req("GET", "/catalog")
    assert resp.status == 500
    text = await resp.text()
    assert "secret internal detail" not in text and "Traceback" not in text
    assert (await resp.json())["error"]["code"] == "internal"


# ── идемпотентность и лимиты ────────────────────────────────────────────────

async def test_idempotency_replay(market):
    offer = await market.make_offer()
    other = await market.make_offer(apple_id="other.acc@icloud.com")
    headers = {"X-Idempotency-Key": "11111111-2222-4333-8444-555555555555"}
    body = {"offer_id": offer["id"], "device": DEVICE}
    first = await market.req("POST", "/orders", json_body=body, headers=headers)
    second = await market.req("POST", "/orders", json_body=body, headers=headers)
    assert first.status == second.status == 200
    assert await first.json() == await second.json()
    assert second.headers.get("Idempotent-Replayed") == "true"
    assert len(market.yk.payments) == 1
    mismatch = await market.req("POST", "/orders", json_body={"offer_id": other["id"], "device": DEVICE},
                                headers=headers)
    assert mismatch.status == 409 and (await mismatch.json())["error"]["code"] == "idempotency_mismatch"
    # Тот же ключ у другого пользователя — независимый запрос.
    third = await market.req("POST", "/orders", OTHER_BUYER_ID, json_body={"offer_id": other["id"], "device": DEVICE},
                             headers=headers)
    assert third.status == 200 and (await third.json())["order"]["id"] != (await first.json())["order"]["id"]
    bad = await market.req("POST", "/orders", json_body=body, headers={"X-Idempotency-Key": "bad key!"})
    assert bad.status == 400


async def test_reveal_response_not_stored_for_replay(market):
    _, order = await market.paid_order()
    headers = {"X-Idempotency-Key": "reveal-key-0001"}
    await market.ok("POST", f"/orders/{order['id']}/reveal", headers=headers)
    rows = market.db("SELECT response FROM idempotency")
    assert all("S3cret-Pass!" not in r[0] for r in rows)


async def test_strict_rate_limit_returns_429(make_env):
    limits = replace(RateLimits(), orders=RateLimit(2, 60))
    env = await make_env(rate_limits=limits)
    await env.make_seller()
    offer = await env.make_offer()
    other = await env.make_offer(apple_id="other.acc@icloud.com")
    for _ in range(2):
        await env.req("POST", "/orders", json_body={"offer_id": offer["id"], "device": DEVICE})
    resp = await env.req("POST", "/orders", json_body={"offer_id": offer["id"], "device": DEVICE})
    assert resp.status == 429
    assert (await resp.json())["error"]["code"] == "rate_limited"
    assert int(resp.headers["Retry-After"]) >= 1
    # Другие эндпоинты и другие пользователи не затронуты.
    await env.ok("GET", "/orders")
    assert (await env.req("POST", "/orders", OTHER_BUYER_ID,
                          json_body={"offer_id": other["id"], "device": DEVICE})).status == 200


async def test_user_and_ip_rate_limits(make_env):
    env = await make_env(rate_limits=replace(RateLimits(), user=RateLimit(3, 60), ip=RateLimit(5, 60)))
    for _ in range(3):
        await env.ok("GET", "/me")
    assert (await env.req("GET", "/me")).status == 429
    await env.ok("GET", "/me", OTHER_BUYER_ID)
    assert (await env.req("GET", "/me", OTHER_BUYER_ID)).status == 429  # лимит по IP (6-й запрос)
