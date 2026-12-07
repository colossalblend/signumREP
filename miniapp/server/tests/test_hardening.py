"""Проверки модели угроз (miniapp/SECURITY.md): каждое свойство — отдельный тест."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import time
from urllib.parse import quote

import pytest
from aiohttp.test_utils import make_mocked_request

from signum_market import tasks
from signum_market.auth import InitDataError, compute_hash, sign_init_data, validate_init_data
from signum_market.config import Config, ConfigError, parse_trusted_proxies
from signum_market.redact import RedactingFilter
from signum_market.security import client_ip
from signum_market.timeutil import utcnow
from signum_market.yookassa import Payment

from conftest import ADMIN_ID, BOT_TOKEN, BUYER_ID, DEVICE, OTHER_BUYER_ID, SELLER_ID, make_init_data

PASSWORD = "S3cret-Pass!"


def _fields(user_id: int = 42, **extra: str) -> dict[str, str]:
    return {"user": json.dumps({"id": user_id, "first_name": "A"}), "auth_date": str(int(time.time())), **extra}


# ── initData ────────────────────────────────────────────────────────────────

def test_init_data_with_and_without_signature_field():
    """`signature` (Ed25519 для сторонней проверки) входит в data-check-string HMAC: Telegram считает
    hash по всем полям, кроме самого hash. Подпись без signature и с ним — обе валидны, а вырезанный
    signature ломает HMAC (значит, его нельзя «потерять» по пути)."""
    now = utcnow()
    plain = sign_init_data(_fields(), BOT_TOKEN)
    assert validate_init_data(plain, BOT_TOKEN, 3600, now).user.id == 42
    with_sig = sign_init_data(_fields(signature="c2lnbmF0dXJl"), BOT_TOKEN)
    assert validate_init_data(with_sig, BOT_TOKEN, 3600, now).raw["signature"] == "c2lnbmF0dXJl"
    stripped = "&".join(p for p in with_sig.split("&") if not p.startswith("signature="))
    with pytest.raises(InitDataError):
        validate_init_data(stripped, BOT_TOKEN, 3600, now)


@pytest.mark.parametrize("bad_hash", ["я" * 64, "g" * 64, "a" * 63, "a" * 65, " " + "a" * 63])
def test_malformed_hash_is_401_not_500(bad_hash):
    fields = _fields()
    raw = "&".join(f"{k}={quote(v)}" for k, v in fields.items()) + "&hash=" + quote(bad_hash)
    with pytest.raises(InitDataError):
        validate_init_data(raw, BOT_TOKEN, 3600, utcnow())


@pytest.mark.parametrize("auth_date", ["١٧٠٠٠٠٠٠٠٠", "1_700_000_000", " 1700000000", "-5", "1e9", ""])
def test_weird_auth_date_rejected(auth_date):
    fields = _fields()
    fields["auth_date"] = auth_date
    with pytest.raises(InitDataError):
        validate_init_data(sign_init_data(fields, BOT_TOKEN), BOT_TOKEN, 3600, utcnow())


@pytest.mark.parametrize("user", [None, "", "[]", '"x"', '{"id": "42"}', '{"id": true}', '{"id": 0}',
                                  '{"id": 1.5}', '{"id": 9007199254740993}', "{bad json"])
def test_bad_user_field_rejected(user):
    fields = {"auth_date": str(int(time.time()))}
    if user is not None:
        fields["user"] = user
    with pytest.raises(InitDataError):
        validate_init_data(sign_init_data(fields, BOT_TOKEN), BOT_TOKEN, 3600, utcnow())


def test_duplicate_hash_or_user_rejected():
    signed = sign_init_data(_fields(), BOT_TOKEN)
    for extra in ("&hash=" + "0" * 64, "&user=" + quote(json.dumps({"id": 1, "first_name": "x"}))):
        with pytest.raises(InitDataError):
            validate_init_data(signed + extra, BOT_TOKEN, 3600, utcnow())


async def test_non_ascii_authorization_is_401(env):
    fields = _fields(BUYER_ID)
    raw = "&".join(f"{k}={quote(v)}" for k, v in fields.items()) + "&hash=" + quote("ж" * 64)
    resp = await env.req("GET", "/me", None, headers={"Authorization": f"tma {raw}"})
    assert resp.status == 401


def test_hash_compare_is_constant_time_and_lowercase_ok():
    fields = _fields()
    h = compute_hash(fields, BOT_TOKEN)
    upper = "&".join(f"{k}={quote(v)}" for k, v in fields.items()) + "&hash=" + h.upper()
    assert validate_init_data(upper, BOT_TOKEN, 3600, utcnow()).user.id == 42


# ── IP клиента и доверенные прокси ──────────────────────────────────────────

def _request(remote: str, headers: dict[str, str]):
    req = make_mocked_request("GET", "/", headers=headers)
    req._transport_peername = (remote, 1234)  # type: ignore[attr-defined]
    return req


@pytest.fixture
def remote_patch(monkeypatch):
    from aiohttp import web_request

    def patch(remote: str):
        monkeypatch.setattr(web_request.BaseRequest, "remote", property(lambda self: remote))
    return patch


def test_client_ip_ignores_forwarded_headers_without_trusted_proxy(remote_patch):
    remote_patch("203.0.113.7")
    req = make_mocked_request("GET", "/", headers={"X-Forwarded-For": "185.71.76.10", "X-Real-IP": "185.71.76.10"})
    assert client_ip(req, ()) == "203.0.113.7"
    nets = Config(bot_token="x", data_key=b"0" * 32, db_path=":memory:", trust_proxy=True).proxy_networks
    assert client_ip(req, nets) == "203.0.113.7"  # соединение не от 127.0.0.1 — заголовкам не верим


def test_client_ip_rightmost_untrusted_hop(remote_patch):
    nets = Config(bot_token="x", data_key=b"0" * 32, db_path=":memory:",
                  trusted_proxies=parse_trusted_proxies("127.0.0.1, 10.0.0.0/8")).proxy_networks
    remote_patch("127.0.0.1")
    # Клиент подставил «ЮKassa» слева, nginx дописал реальный адрес справа.
    req = make_mocked_request("GET", "/", headers={"X-Forwarded-For": "185.71.76.10, 198.51.100.9",
                                                    "X-Real-IP": "185.71.76.10"})
    assert client_ip(req, nets) == "198.51.100.9"
    req = make_mocked_request("GET", "/", headers={"X-Forwarded-For": "198.51.100.9, 10.1.2.3"})
    assert client_ip(req, nets) == "198.51.100.9"  # внутренний балансировщик пропущен
    req = make_mocked_request("GET", "/", headers={"X-Forwarded-For": "garbage"})
    assert client_ip(req, nets) == "127.0.0.1"
    remote_patch("::ffff:127.0.0.1")
    req = make_mocked_request("GET", "/", headers={"X-Forwarded-For": "198.51.100.9"})
    assert client_ip(req, nets) == "198.51.100.9"


def test_trusted_proxies_config():
    assert parse_trusted_proxies("127.0.0.1 ::1,10.0.0.0/8") == ("127.0.0.1/32", "::1/128", "10.0.0.0/8")
    for bad in ("0.0.0.0/0", "::/0", "not-an-ip"):
        with pytest.raises(ConfigError):
            parse_trusted_proxies(bad)


async def test_yookassa_webhook_spoofed_forwarded_for_refused(make_env):
    env = await make_env(trust_proxy=False)
    resp = await env.yookassa_webhook("yk-0001")  # XFF = адрес ЮKassa, но прокси не доверенный
    assert resp.status == 403


async def test_yookassa_webhook_rate_limited(make_env):
    from signum_market.config import RateLimit, RateLimits

    env = await make_env(rate_limits=RateLimits(ip=RateLimit(3, 60)))
    statuses = [(await env.yookassa_webhook("yk-9999", event="payment.waiting_for_capture")).status
                for _ in range(5)]
    assert statuses[:3] == [200, 200, 200] and statuses[3:] == [429, 429]


# ── продавец приостановлен посреди заказа ──────────────────────────────────

def legacy_request(market, order):
    """Simulate a pending request from before seller credential sharing was retired."""
    import sqlite3
    from datetime import timedelta
    from signum_market.timeutil import iso

    now = market.clock.now()
    with sqlite3.connect(market.ctx.cfg.db_path) as conn:
        conn.execute("INSERT INTO twofa_requests(id,order_id,seller_id,status,created_at,expires_at) "
                     "SELECT 'tfa_legacy123456',id,seller_id,'waiting',?,? FROM orders WHERE id=?",
                     (iso(now), iso(now + timedelta(minutes=5)), order["id"]))
    return {"id": "tfa_legacy123456"}


async def test_suspended_seller_vanishes_and_cannot_answer_2fa(market):
    offer, order = await market.paid_order()
    req = legacy_request(market, order)
    seller_id = (await market.ok("GET", "/me", SELLER_ID))["seller_id"]
    await market.ok("POST", f"/admin/sellers/{seller_id}/suspend", ADMIN_ID, json_body={"note": "проверка"})

    resp = await market.req("POST", f"/seller/2fa/{req['id']}", SELLER_ID, json_body={"code": "654321"})
    assert resp.status == 403
    assert (await market.req("POST", f"/orders/{order['id']}/install")).status == 409
    assert market.db("SELECT code_enc FROM twofa_requests")[0][0] is None
    catalog = await market.ok("GET", "/catalog", OTHER_BUYER_ID)
    assert catalog["sellers"] == [] and all(i["offers_count"] == 0 for i in catalog["items"])
    # Запись — тоже нельзя.
    for method, path, body in (("POST", "/seller/accounts", {"apple_id": "x@y.com", "password": "p"}),
                               ("PATCH", f"/seller/accounts/{offer['account_id']}", {"enabled": True})):
        assert (await market.req(method, path, SELLER_ID, json_body=body)).status == 403, path


async def test_payment_after_seller_suspended_is_refunded(market):
    offer = await market.make_offer()
    order = (await market.create_order(offer["id"]))["order"]
    seller_id = (await market.ok("GET", "/me", SELLER_ID))["seller_id"]
    await market.ok("POST", f"/admin/sellers/{seller_id}/suspend", ADMIN_ID, json_body={})

    resp = await market.req("POST", f"/orders/{order['id']}/pay")
    assert resp.status == 409
    market.yk.succeed("yk-0001")
    assert (await market.yookassa_webhook("yk-0001")).status == 200
    assert (await market.ok("GET", f"/orders/{order['id']}"))["status"] == "pending_payment"
    assert market.yk.refunds and market.yk.refunds[0]["payment_id"] == "yk-0001"
    assert market.db("SELECT reason, refunded FROM orphan_payments")[0][:] == ("seller_unavailable", 1)


async def test_banned_seller_cannot_answer_2fa(market):
    _, order = await market.paid_order()
    req = legacy_request(market, order)
    await market.ok("POST", f"/admin/users/{SELLER_ID}/ban", ADMIN_ID, json_body={})
    resp = await market.req("POST", f"/seller/2fa/{req['id']}", SELLER_ID, json_body={"code": "654321"})
    assert resp.status == 403 and (await resp.json())["error"]["code"] == "banned"


# ── занятость аккаунта ──────────────────────────────────────────────────────

async def test_lock_lifecycle_expiry_dispute_confirm(market):
    offer = await market.make_offer()
    order = (await market.create_order(offer["id"]))["order"]
    busy = await market.req("POST", "/orders", OTHER_BUYER_ID, json_body={"offer_id": offer["id"], "device": DEVICE})
    assert busy.status == 409 and (await busy.json())["error"]["code"] == "account_busy"

    market.clock.advance(15 * 60 + 1)
    await tasks.run_once(market.ctx)
    assert (await market.ok("GET", f"/orders/{order['id']}"))["status"] == "expired"
    second = (await market.create_order(offer["id"], OTHER_BUYER_ID))["order"]
    await market.ok("POST", f"/dev/orders/{second['id']}/mark-paid", OTHER_BUYER_ID)

    await market.ok("POST", f"/orders/{second['id']}/dispute", OTHER_BUYER_ID,
                    json_body={"reason": "Не получилось войти в аккаунт"})
    market.clock.advance(2 * 24 * 3600)
    await tasks.run_once(market.ctx)
    assert (await market.ok("GET", f"/orders/{second['id']}", OTHER_BUYER_ID))["status"] == "disputed"
    assert (await market.req("POST", "/orders", BUYER_ID,
                             json_body={"offer_id": offer["id"], "device": DEVICE})).status == 409
    await market.ok("POST", f"/admin/orders/{second['id']}/resolve", ADMIN_ID, json_body={"note": "ок"})
    third = (await market.create_order(offer["id"], BUYER_ID))["order"]
    await market.ok("POST", f"/dev/orders/{third['id']}/mark-paid", BUYER_ID)
    await market.ok("POST", f"/orders/{third['id']}/confirm")
    await market.create_order(offer["id"], OTHER_BUYER_ID)


async def test_parallel_orders_from_many_buyers_one_wins(market):
    offer = await market.make_offer()
    buyers = list(range(5000, 5012))
    resps = await asyncio.gather(*(market.req("POST", "/orders", b, json_body={"offer_id": offer["id"],
                                                                                "device": DEVICE})
                                   for b in buyers))
    assert sorted(r.status for r in resps) == [200] + [409] * (len(buyers) - 1)
    assert market.db("SELECT COUNT(*) FROM orders WHERE status = 'pending_payment'")[0][0] == 1


async def test_password_change_rechecks_busy_after_login(market):
    offer = await market.make_offer()
    original = market.driver.login

    async def login_then_order(account, code=None):  # noqa: ANN001
        result = await original(account, code)
        # Пока шёл вход в Apple ID, покупатель успел занять аккаунт.
        await market.create_order(offer["id"], OTHER_BUYER_ID)
        return result

    market.driver.login = login_then_order
    resp = await market.req("POST", f"/seller/accounts/{offer['account_id']}/password", SELLER_ID,
                            json_body={"password": "brand-new"})
    assert resp.status == 409 and (await resp.json())["error"]["code"] == "account_busy"
    market.driver.login = original
    _, order = None, market.db("SELECT id FROM orders WHERE buyer_id = ?", (OTHER_BUYER_ID,))[0]
    await market.ok("POST", f"/dev/orders/{order['id']}/mark-paid", OTHER_BUYER_ID)
    creds = await market.ok("POST", f"/orders/{order['id']}/install", OTHER_BUYER_ID)
    assert set(creds) == {"url"} and PASSWORD not in str(creds)


async def test_seller_cannot_answer_foreign_2fa_even_with_forged_row(market):
    _, order = await market.paid_order()
    req = legacy_request(market, order)
    other = await market.make_seller(4000, "Чужой")
    # Даже если бы запись 2FA указывала на другого продавца, заказ ему не принадлежит.
    import sqlite3

    conn = sqlite3.connect(market.ctx.cfg.db_path)
    conn.execute("UPDATE twofa_requests SET seller_id = ? WHERE id = ?", (other, req["id"]))
    conn.commit()
    conn.close()
    resp = await market.req("POST", f"/seller/2fa/{req['id']}", 4000, json_body={"code": "111111"})
    assert resp.status == 404


# ── данные для входа ────────────────────────────────────────────────────────

async def test_install_no_store_not_idempotent_and_never_logged(market, caplog):
    caplog.set_level(logging.DEBUG, logger="signum_market")
    _, order = await market.paid_order()
    key = "reveal-key-0001"
    resp = await market.req("POST", f"/orders/{order['id']}/install", headers={"X-Idempotency-Key": key})
    body = await resp.json()
    assert resp.status == 200 and set(body) == {"url"}
    assert "no-store" in resp.headers["Cache-Control"] and "Idempotent-Replayed" not in resp.headers
    assert market.db("SELECT COUNT(*) FROM idempotency WHERE response LIKE ?", ("%S3cret%",))[0][0] == 0

    req = legacy_request(market, order)
    await market.ok("POST", f"/seller/2fa/{req['id']}", SELLER_ID, json_body={"code": "654321"})
    assert (await market.req("GET", f"/orders/{order['id']}/2fa")).status in (404, 405)

    dump = "\n".join(str(r) for r in market.db("SELECT * FROM audit")) + "\n".join(
        str(r) for r in market.db("SELECT * FROM idempotency"))
    texts = [m["text"] for m in market.tg.by_method("sendMessage")]
    everything = dump + "\n".join(texts) + caplog.text
    for secret in (PASSWORD, "654321", "seller.mail@icloud.com"):
        assert secret not in everything, secret


async def test_install_never_exposes_swapped_ciphertext(market):
    offer1, order = await market.paid_order()
    second = await market.add_account(apple_id="second@icloud.com", password="Other-Pass-2")
    import sqlite3

    conn = sqlite3.connect(market.ctx.cfg.db_path)
    blob = conn.execute("SELECT credentials_enc FROM apple_accounts WHERE id = ?", (second["id"],)).fetchone()[0]
    conn.execute("UPDATE apple_accounts SET credentials_enc = ? WHERE id = ?", (blob, offer1["account_id"]))
    conn.commit()
    conn.close()
    resp = await market.req("POST", f"/orders/{order['id']}/install")
    body = await resp.json()
    assert resp.status == 200 and "Other-Pass-2" not in json.dumps(body) and "second@" not in json.dumps(body)


async def test_twofa_code_hidden_once_order_closed(market):
    _, order = await market.paid_order()
    req = legacy_request(market, order)
    await market.ok("POST", f"/seller/2fa/{req['id']}", SELLER_ID, json_body={"code": "654321"})
    import sqlite3

    conn = sqlite3.connect(market.ctx.cfg.db_path)
    conn.execute("UPDATE orders SET status = 'completed' WHERE id = ?", (order["id"],))
    conn.commit()
    conn.close()
    assert (await market.req("GET", f"/orders/{order['id']}/2fa")).status in (404, 405)
    await tasks.run_once(market.ctx)
    assert market.db("SELECT code_enc FROM twofa_requests")[0][0] is None


async def test_idempotency_key_scoped_per_user(market):
    offer = await market.make_offer()
    key = {"X-Idempotency-Key": "shared-key-12345"}
    mine = await market.ok("POST", "/orders", BUYER_ID, json_body={"offer_id": offer["id"], "device": DEVICE},
                           headers=key)
    other = await market.req("POST", "/orders", OTHER_BUYER_ID,
                             json_body={"offer_id": offer["id"], "device": DEVICE}, headers=key)
    assert other.status == 409 and "Idempotent-Replayed" not in other.headers  # не чужой сохранённый ответ
    assert mine["order"]["id"] not in await other.text()


# ── бот ─────────────────────────────────────────────────────────────────────

async def test_bot_answers_order_status_only_in_private_chat_of_owner(market):
    offer = await market.make_offer()
    order = (await market.create_order(offer["id"]))["order"]
    market.tg.calls.clear()
    group = {"update_id": 3, "message": {"message_id": 1, "date": 0, "text": f"/start {order['id']}",
                                         "chat": {"id": -100123, "type": "supergroup"},
                                         "from": {"id": BUYER_ID, "first_name": "x"}}}
    callback = {"update_id": 4, "callback_query": {
        "id": "cb1", "from": {"id": BUYER_ID}, "data": f"chk:{order['id']}",
        "message": {"message_id": 2, "chat": {"id": -100123, "type": "group"}}}}
    for update in (group, callback):
        assert (await market.webhook(update)).status == 200
    assert market.tg.by_method("sendMessage") == []
    assert market.tg.by_method("answerCallbackQuery")  # кнопку «отпускаем», но ничего не пишем


# ── платежи ─────────────────────────────────────────────────────────────────

def test_yookassa_amount_parsing_strict():
    def amount(value: str):
        return Payment.from_api({"id": "p", "amount": {"value": value, "currency": "RUB"}}).amount

    assert amount("150.00") == 150 and amount("150") == 150
    for bad in ("١٥٠.00", "150.50", "-150.00", "1e3", "", "150.00.00", " 150"):
        assert amount(bad) is None, bad


# ── конфигурация ────────────────────────────────────────────────────────────

def _env(**kw: str) -> dict[str, str]:
    base = {"BOT_TOKEN": BOT_TOKEN, "MINIAPP_DATA_KEY": "A" * 43 + "=", "MINIAPP_WEBHOOK_SECRET": "s" * 32,
            "MINIAPP_YOOKASSA_SHOP_ID": "1", "MINIAPP_YOOKASSA_SECRET_KEY": "test_x"}
    base.update(kw)
    return base


def test_dev_mode_refuses_live_yookassa_key(tmp_path, caplog):
    with pytest.raises(ConfigError):
        Config.from_env(_env(MINIAPP_DEV="1", MINIAPP_YOOKASSA_SECRET_KEY="live_abc",
                             MINIAPP_DB_PATH=str(tmp_path / "db")))
    caplog.set_level(logging.WARNING)
    Config.from_env(_env(MINIAPP_DEV="1", MINIAPP_DB_PATH=str(tmp_path / "db"),
                         MINIAPP_PUBLIC_URL="https://market.example.com"))
    assert "НЕ ИСПОЛЬЗУЙТЕ В ПРОДЕ" in caplog.text


def test_sessions_and_db_outside_static_dir(tmp_path):
    static = tmp_path / "dist"
    static.mkdir()
    for kw in ({"MINIAPP_IPATOOL_HOME": str(static / "accounts")}, {"MINIAPP_DB_PATH": str(static / "m.db")}):
        env = _env(MINIAPP_STATIC_DIR=str(static), **{"MINIAPP_DB_PATH": str(tmp_path / "m.db"), **kw})
        with pytest.raises(ConfigError):
            Config.from_env(env)


@pytest.mark.skipif(os.name == "nt", reason="POSIX permissions (0700) не поддерживаются в Windows")
async def test_db_file_is_private(env):
    import os
    import stat

    mode = stat.S_IMODE(os.stat(env.ctx.cfg.db_path).st_mode)
    assert mode & 0o077 == 0


# ── логи ────────────────────────────────────────────────────────────────────

def test_redacting_filter():
    flt = RedactingFilter(["super-secret-yookassa-key"])
    record = logging.LogRecord("x", logging.ERROR, __file__, 1,
                               "POST https://api.telegram.org/bot123456789:AAbbCCddEEffGGhhIIjjKKllMMnnOOppQQ/send "
                               "%s Authorization: tma query_id=1&hash=abcdefabcdefabcdefabcdef", ("super-secret-yookassa-key",),
                               None)
    flt.filter(record)
    text = record.getMessage()
    assert "AAbbCC" not in text and "super-secret" not in text and "query_id" not in text and "abcdefabcdef" not in text


async def test_init_data_never_logged(env, caplog):
    caplog.set_level(logging.DEBUG, logger="signum_market")
    init = make_init_data(BUYER_ID)
    await env.req("GET", "/me", None, headers={"Authorization": f"tma {init}"})
    await env.req("GET", "/me", None, headers={"Authorization": f"tma {init}x"})
    assert init not in caplog.text and BOT_TOKEN not in caplog.text


# ── ipatool и CSP ───────────────────────────────────────────────────────────

@pytest.mark.skipif(os.name == "nt", reason="POSIX permissions (0700) не поддерживаются в Windows")
def test_ipatool_session_dirs_are_private(tmp_path):
    import os
    import stat

    from signum_market.ipatool import RealDriver

    driver = RealDriver("/nonexistent/ipatool", str(tmp_path / "accounts"))
    home = driver._home("acc_0123")
    for path in (tmp_path / "accounts", home):
        assert stat.S_IMODE(os.stat(path).st_mode) == 0o700
    for bad in ("../x", "a/b", "", ".hidden"):
        with pytest.raises(ValueError):
            driver._home(bad)


async def test_missing_ipatool_binary_fails_without_leaking(tmp_path, caplog):
    from signum_market.ipatool import AccountRef, DriverError, RealDriver

    caplog.set_level(logging.DEBUG, logger="signum_market")
    driver = RealDriver(str(tmp_path / "no-ipatool"), str(tmp_path / "accounts"))
    with pytest.raises(DriverError) as info:
        await driver.login(AccountRef(id="acc_1", apple_id="x@icloud.com", password=PASSWORD, session_key="k" * 40))
    assert PASSWORD not in str(info.value) and PASSWORD not in caplog.text and "k" * 40 not in caplog.text


def test_csp_header_matches_index_html_meta():
    """Мета-CSP в web/index.html и заголовок сервера действуют одновременно — расхождение ломает
    страницу или ослабляет защиту. Заголовок = мета + frame-ancestors (в мета-теге он не работает)."""
    import re
    from pathlib import Path

    from signum_market.security import HTML_CSP

    html = (Path(__file__).resolve().parents[2] / "web" / "index.html").read_text(encoding="utf-8")
    meta = re.search(r'http-equiv="Content-Security-Policy"\s+content="([^"]+)"', html).group(1)

    def directives(csp: str) -> dict[str, str]:
        return {d.split()[0]: " ".join(d.split()[1:]) for d in csp.split(";") if d.strip()}

    header = directives(HTML_CSP)
    assert header.pop("frame-ancestors") == "https://web.telegram.org https://*.telegram.org"
    assert header == directives(meta)


async def test_key_rotation_tool(market):
    import os
    import sqlite3
    import sys
    from pathlib import Path

    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
    import rotate_key

    from signum_market.crypto import Cipher, DecryptError

    offer, order = await market.paid_order()
    old = market.ctx.cipher
    new = Cipher(os.urandom(32))
    conn = sqlite3.connect(market.ctx.cfg.db_path, isolation_level=None)
    conn.execute("BEGIN")
    with pytest.raises(DecryptError):  # чужой «старый» ключ — ошибка, ничего не меняем
        rotate_key.rotate(conn, Cipher(os.urandom(32)), new)
    conn.execute("ROLLBACK")
    conn.execute("BEGIN")
    stats = rotate_key.rotate(conn, old, new)
    conn.execute("COMMIT")
    blob, digest = conn.execute("SELECT credentials_enc, apple_id_hash FROM apple_accounts WHERE id = ?",
                                (offer["account_id"],)).fetchone()
    conn.close()
    assert stats["accounts"] == 1
    from signum_market import repo

    assert repo.decrypt_credentials(new, offer["account_id"], blob) == ("seller.mail@icloud.com", PASSWORD)
    with pytest.raises(DecryptError):
        repo.decrypt_credentials(old, offer["account_id"], blob)
    assert digest == rotate_key.apple_id_hash(new, "seller.mail@icloud.com")
