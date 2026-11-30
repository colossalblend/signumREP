from __future__ import annotations

import time
from datetime import datetime, timezone
from urllib.parse import parse_qsl, urlencode

import pytest

from signum_market.auth import InitDataError, compute_hash, validate_init_data

from conftest import ADMIN_ID, BOT_TOKEN, BUYER_ID, make_init_data


def now() -> datetime:
    return datetime.now(timezone.utc)


def test_valid_init_data():
    data = validate_init_data(make_init_data(42, first_name="Иван"), BOT_TOKEN, 3600, now())
    assert data.user.id == 42
    assert data.user.first_name == "Иван"
    assert data.user.username == "u42"


def test_signature_field_is_part_of_hmac():
    raw = make_init_data(42, extra={"signature": "abc_DEF-123"})
    assert validate_init_data(raw, BOT_TOKEN, 3600, now()).user.id == 42
    fields = dict(parse_qsl(raw))
    fields["signature"] = "changed"
    with pytest.raises(InitDataError):
        validate_init_data(urlencode(fields), BOT_TOKEN, 3600, now())


def test_wrong_token_rejected():
    with pytest.raises(InitDataError):
        validate_init_data(make_init_data(42, token="999:other"), BOT_TOKEN, 3600, now())


def test_tampered_user_rejected():
    fields = dict(parse_qsl(make_init_data(42)))
    fields["user"] = fields["user"].replace("42", "43")
    with pytest.raises(InitDataError):
        validate_init_data(urlencode(fields), BOT_TOKEN, 3600, now())


def test_missing_hash_and_garbage_rejected():
    fields = dict(parse_qsl(make_init_data(42)))
    del fields["hash"]
    for raw in (urlencode(fields), "", "garbage", "a=1&a=2&hash=" + "0" * 64, "x" * 5000):
        with pytest.raises(InitDataError):
            validate_init_data(raw, BOT_TOKEN, 3600, now())


def test_duplicate_keys_rejected():
    raw = make_init_data(42)
    with pytest.raises(InitDataError):
        validate_init_data(raw + "&auth_date=1", BOT_TOKEN, 3600, now())


def test_expired_rejected():
    with pytest.raises(InitDataError, match="устарела"):
        validate_init_data(make_init_data(42, auth_date=int(time.time()) - 3601), BOT_TOKEN, 3600, now())


def test_future_rejected_but_small_skew_ok():
    with pytest.raises(InitDataError, match="время на телефоне"):
        validate_init_data(make_init_data(42, auth_date=int(time.time()) + 120), BOT_TOKEN, 3600, now())
    assert validate_init_data(make_init_data(42, auth_date=int(time.time()) + 30), BOT_TOKEN, 3600, now())


def test_hash_matches_reference_algorithm():
    import hashlib
    import hmac

    fields = {"auth_date": "1", "user": '{"id":1}', "query_id": "q", "signature": "s"}
    secret = hmac.new(b"WebAppData", BOT_TOKEN.encode(), hashlib.sha256).digest()
    dcs = "auth_date=1\nquery_id=q\nsignature=s\nuser={\"id\":1}"
    assert compute_hash(fields, BOT_TOKEN) == hmac.new(secret, dcs.encode(), hashlib.sha256).hexdigest()


async def test_api_requires_init_data(env):
    resp = await env.req("GET", "/me", user=None)
    assert resp.status == 401
    body = await resp.json()
    assert body["error"]["code"] == "unauthorized"

    for header in ("Bearer x", "tma ", "tma garbage", f"tma {make_init_data(BUYER_ID, token='1:bad')}",
                   f"tma {make_init_data(BUYER_ID, auth_date=int(time.time()) - 7200)}",
                   f"tma {make_init_data(BUYER_ID, auth_date=int(time.time()) + 600)}"):
        resp = await env.req("GET", "/me", user=None, headers={"Authorization": header})
        assert resp.status == 401, header


async def test_me_upserts_user(env):
    me = await env.ok("GET", "/me")
    assert me == {"user": {"id": BUYER_ID, "first_name": "Тест", "username": f"u{BUYER_ID}", "language_code": "ru"},
                  "roles": ["buyer"], "banned": False, "seller_status": "none", "currency": "RUB",
                  "bot_username": "signum_test_bot"}
    assert env.db("SELECT id FROM users WHERE id = ?", (BUYER_ID,))
    admin = await env.ok("GET", "/me", ADMIN_ID)
    assert admin["roles"] == ["buyer", "admin"]


async def test_banned_user(env):
    await env.ok("GET", "/me")
    await env.ok("POST", f"/admin/users/{BUYER_ID}/ban", ADMIN_ID, json_body={"note": "спам"})
    me = await env.ok("GET", "/me")
    assert me["banned"] is True
    for method, path in (("GET", "/catalog"), ("GET", "/orders"), ("POST", "/seller/apply")):
        resp = await env.req(method, path, json_body={"display_name": "Имя"} if method == "POST" else None)
        assert resp.status == 403
        assert (await resp.json())["error"]["code"] == "banned"
    await env.ok("POST", f"/admin/users/{BUYER_ID}/unban", ADMIN_ID, json_body={})
    await env.ok("GET", "/catalog")


async def test_cannot_ban_admin(env):
    await env.ok("GET", "/me", ADMIN_ID)
    resp = await env.req("POST", f"/admin/users/{ADMIN_ID}/ban", ADMIN_ID, json_body={})
    assert resp.status == 409
