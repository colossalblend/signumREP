from __future__ import annotations

import asyncio
import base64
import json
import logging
import sqlite3
import sys
from dataclasses import replace
from pathlib import Path

import pytest

from signum_market import payout_validation as pv
from signum_market import sbp_banks
from signum_market.config import Config, ConfigError, RateLimits

from conftest import ADMIN_ID, BUYER_ID, SELLER_ID

SELLER2_ID = 2001
CARD = "4242 4242 4242 4242"
CARD_DIGITS = "4242424242424242"
TRC20 = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t"          # контракт USDT в TRON
TON_EQ = "EQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqB2N"
TON_USDT_MASTER = "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs"
SBER = "100000000111"


def grant(env, seller_id: str, amount: int, status: str = "completed") -> None:
    """Начислить продавцу завершённую продажу на amount (комиссия 0)."""
    conn = sqlite3.connect(env.ctx.cfg.db_path)
    try:
        n = conn.execute("SELECT COUNT(*) FROM orders").fetchone()[0]
        conn.execute(
            "INSERT INTO orders (id, buyer_id, offer_id, account_id, seller_id, app_id, price, currency,"
            " commission_percent, storefront, device_model, device_ios, status, payment_provider, created_at,"
            " pay_until, updated_at) VALUES (?, ?, 'off_x', ?, ?, 'vk', ?, 'RUB', 0, 'RU', 'iPhone 15', '18.1',"
            " ?, 'yookassa', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
            (f"ord_t_{n}", BUYER_ID, f"acc_t_{n}", seller_id, amount, status))
        conn.commit()
    finally:
        conn.close()


def card_body(amount: int = 1000, **extra) -> dict:
    return {"method": "card", "amount": amount, "card": {"number": CARD, "holder": "Ivan Petrov"}, **extra}


def sbp_body(amount: int = 1000, phone: str = "8 (916) 123-45-67", **extra) -> dict:
    return {"method": "sbp", "amount": amount,
            "sbp": {"phone": phone, "bank_id": SBER, "recipient": "Иван Петров"}, **extra}


def crypto_body(network: str = "USDT_TRC20", address: str = TRC20, amount: int = 1000, **extra) -> dict:
    return {"method": "crypto", "amount": amount, "crypto": {"network": network, "address": address}, **extra}


@pytest.fixture
async def rich(market):
    sid = (await market.ok("GET", "/me", SELLER_ID))["seller_id"]
    grant(market, sid, 5000)
    market.sid = sid
    return market


# ── чистые проверки реквизитов ──────────────────────────────────────────────

@pytest.mark.parametrize("number", ["4242424242424242", "4242 4242 4242 4242", "4242-4242-4242-4242",
                                    "5555555555554444", "2200000000000004", "4000000000000000006"])
def test_card_valid(number):
    assert pv.normalize_card(number)["number"] == number.replace(" ", "").replace("-", "")


@pytest.mark.parametrize("number", ["4242424242424241", "424242424242424", "42424242424242424242", "4242a24242424242",
                                    "", "４２４２４２４２４２４２４２４２"])
def test_card_invalid(number):
    with pytest.raises(pv.PayoutDataError) as exc:
        pv.normalize_card(number)
    assert exc.value.message == "Проверьте номер карты"


def test_card_holder():
    assert pv.normalize_card(CARD, "  Ivan   Petrov-Smirnov ")["holder"] == "Ivan Petrov-Smirnov"
    assert "holder" not in pv.normalize_card(CARD, "")
    for bad in ("Ivan2", "x" * 61, "<script>"):
        with pytest.raises(pv.PayoutDataError):
            pv.normalize_card(CARD, bad)


@pytest.mark.parametrize("phone", ["+79161234567", "89161234567", "79161234567", "+7 (916) 123-45-67",
                                   "8 916 123 45 67", "9161234567"])
def test_phone_valid(phone):
    assert pv.normalize_phone(phone) == "+79161234567"


@pytest.mark.parametrize("phone", ["+19161234567", "916123456", "+791612345678", "8916123456a", "", "+7 916 123"])
def test_phone_invalid(phone):
    with pytest.raises(pv.PayoutDataError):
        pv.normalize_phone(phone)


def test_sbp_bank_and_recipient():
    dest = pv.normalize_sbp("+79161234567", SBER, "Иван П.")
    assert dest["bank_name"] == "Сбербанк" and dest["recipient"] == "Иван П."
    assert pv.label_for(dest) == "СБП · Сбербанк · +7 ••• •••-45-67"
    for bank in ("", "999999999999", "сбер"):
        with pytest.raises(pv.PayoutDataError) as exc:
            pv.normalize_sbp("+79161234567", bank, "Иван Петров")
        assert "банк" in exc.value.message
    for name in ("И", "Иван1", "x" * 81, "Иван\u0000"):
        with pytest.raises(pv.PayoutDataError):
            pv.normalize_sbp("+79161234567", SBER, name)


def test_bank_directory():
    banks = sbp_banks.catalog()
    assert len(banks) >= 50 and all(len(b["id"]) == 12 and b["id"].isdigit() for b in banks)
    assert sbp_banks.get(SBER)["name"] == "Сбербанк"


def _mutate(address: str, index: int) -> str:
    ch = address[index]
    alphabet = pv.B58_ALPHABET if not address.startswith("bc1") else pv.BECH32_CHARSET
    repl = next(a for a in alphabet if a != ch and a not in "0OIl")
    return address[:index] + repl + address[index + 1:]


def test_trc20():
    assert pv.normalize_crypto("USDT_TRC20", TRC20)["address"] == TRC20
    generated = pv.b58check_encode(b"\x41" + bytes(range(20)))
    assert pv.is_trc20_address(generated)
    for bad in (_mutate(TRC20, 10), _mutate(TRC20, -1), TRC20[:-1], TRC20.lower(),
                pv.b58check_encode(b"\x00" + bytes(range(20))),  # не та версия (это BTC P2PKH)
                "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa", "T" + "1" * 33):
        assert not pv.is_trc20_address(bad), bad
    with pytest.raises(pv.PayoutDataError) as exc:
        pv.normalize_crypto("USDT_TRC20", _mutate(TRC20, 5))
    assert exc.value.message == "Адрес не похож на USDT TRC-20"


def test_ton():
    for good in (TON_EQ, TON_USDT_MASTER, "0:" + "ab" * 32, "-1:" + "0" * 64):
        assert pv.is_ton_address(good), good
    raw = base64.urlsafe_b64decode(TON_EQ)
    non_bounceable = bytes([0x51]) + raw[1:34]
    nb = base64.urlsafe_b64encode(non_bounceable + pv.crc16_xmodem(non_bounceable).to_bytes(2, "big")).decode()
    assert nb.startswith("UQ") and pv.is_ton_address(nb)
    std = nb.replace("-", "+").replace("_", "/")
    assert pv.is_ton_address(std)
    testnet = bytes([0x91]) + raw[1:34]
    testnet_addr = base64.urlsafe_b64encode(testnet + pv.crc16_xmodem(testnet).to_bytes(2, "big")).decode()
    assert pv.ton_address_error(testnet_addr) == "Это адрес тестовой сети TON"
    for bad in (TON_EQ[:-1] + ("M" if TON_EQ[-1] != "M" else "N"), TON_EQ[:20] + "A" + TON_EQ[21:], TON_EQ[:-1],
                "1:" + "ab" * 32, "0:" + "ab" * 31, TRC20):
        assert not pv.is_ton_address(bad), bad
    dest = pv.normalize_crypto("USDT_TON", TON_EQ, "  12345 deposit ")
    assert dest["memo"] == "12345 deposit"
    with pytest.raises(pv.PayoutDataError):
        pv.normalize_crypto("TON", TON_EQ, "x" * 121)
    with pytest.raises(pv.PayoutDataError):
        pv.normalize_crypto("TON", TON_EQ, "bad\u0007memo")
    with pytest.raises(pv.PayoutDataError):
        pv.normalize_crypto("USDT_TRC20", TRC20, "memo")
    assert pv.normalize_crypto("TON", "0:" + "AB" * 32)["address"] == "0:" + "ab" * 32


BTC_VALID = [
    "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa",                                          # P2PKH (genesis)
    "3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy",                                          # P2SH
    "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4",                                  # BIP-173 P2WPKH
    "BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4",                                  # то же, верхний регистр
    "bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3",              # BIP-173 P2WSH
    "bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0",              # BIP-350 taproot
]


@pytest.mark.parametrize("address", BTC_VALID)
def test_btc_valid(address):
    assert pv.is_btc_address(address)


def test_btc_invalid():
    bad = [
        _mutate(BTC_VALID[0], 8), _mutate(BTC_VALID[1], -2), BTC_VALID[2][:-1] + "5",
        "bc1qW508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4",                               # смешанный регистр
        "tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kpg8shz",                               # testnet
        TRC20,
        # v0 в кодировке bech32m и v1 в bech32 — запрещены BIP-350
        pv.bech32_encode("bc", [0] + pv.convertbits(bytes(20), 8, 5, True), pv.BECH32M_CONST),
        pv.bech32_encode("bc", [1] + pv.convertbits(bytes(32), 8, 5, True), pv.BECH32_CONST),
        pv.b58check_encode(b"\x6f" + bytes(20)),                                     # testnet P2PKH
    ]
    for address in bad:
        assert not pv.is_btc_address(address), address
    assert pv.is_btc_address(pv.segwit_encode("bc", 1, bytes(32)))
    with pytest.raises(pv.PayoutDataError) as exc:
        pv.normalize_crypto("BTC", "bc1qinvalid")
    assert exc.value.message == "Адрес не похож на Bitcoin"


def test_labels():
    assert pv.label_for(pv.normalize_card(CARD)) == "Карта •••• 4242"
    assert pv.label_for(pv.normalize_crypto("USDT_TRC20", TRC20)) == "USDT TRC-20 · TR7N…Lj6t"
    assert pv.label_for(pv.normalize_crypto("BTC", BTC_VALID[3])) == "BTC · bc1q…f3t4"


def test_config_env():
    base = {"MINIAPP_DEV": "1"}
    cfg = Config.from_env(base)
    assert cfg.payout_min == 500 and cfg.payout_max_pending == 3
    cfg = Config.from_env({**base, "MINIAPP_PAYOUT_MIN": "1000", "MINIAPP_PAYOUT_MAX_PENDING": "5"})
    assert cfg.payout_min == 1000 and cfg.payout_max_pending == 5
    with pytest.raises(ConfigError):
        Config.from_env({**base, "MINIAPP_PAYOUT_MIN": "0"})


# ── API: продавец ───────────────────────────────────────────────────────────

async def test_options_shape(rich):
    opts = await rich.ok("GET", "/seller/payouts/options", SELLER_ID)
    assert set(opts) == {"currency", "available", "min_amount", "max_pending", "sbp_banks", "sbp_banks_updated_at",
                         "crypto_networks", "saved"}
    assert opts["currency"] == "RUB" and opts["available"] == 5000 and opts["min_amount"] == 500
    assert opts["max_pending"] == 3 and len(opts["sbp_banks"]) == len(sbp_banks.BANKS)
    assert opts["sbp_banks"][0] == {"id": SBER, "name": "Сбербанк"}
    assert any("aliases" in b for b in opts["sbp_banks"])
    assert [n["id"] for n in opts["crypto_networks"]] == ["USDT_TRC20", "USDT_TON", "TON", "BTC"]
    assert opts["crypto_networks"][0]["label"] == "USDT · сеть TRON (TRC-20)"
    assert all(n["hint"] for n in opts["crypto_networks"]) and opts["saved"] == []


async def test_balance_math_and_lifecycle(rich):
    sid = rich.sid
    grant(rich, sid, 700, "paid")  # не завершено — не доступно
    dash = await rich.ok("GET", "/seller/dashboard", SELLER_ID)
    assert (dash["balance"], dash["pending_balance"], dash["payout_reserved"], dash["withdrawn_total"]) == \
        (5000, 700, 0, 0)

    p1 = await rich.ok("POST", "/seller/payouts", SELLER_ID, json_body=card_body(1500))
    assert set(p1) == {"id", "method", "amount", "currency", "status", "destination_label", "created_at"}
    assert p1["status"] == "pending" and p1["destination_label"] == "Карта •••• 4242" and p1["currency"] == "RUB"
    p2 = await rich.ok("POST", "/seller/payouts", SELLER_ID, json_body=sbp_body(1000))
    assert p2["bank_name"] == "Сбербанк" and p2["destination_label"] == "СБП · Сбербанк · +7 ••• •••-45-67"
    p3 = await rich.ok("POST", "/seller/payouts", SELLER_ID, json_body=crypto_body(amount=500))
    assert p3["network"] == "USDT_TRC20" and p3["destination_label"] == "USDT TRC-20 · TR7N…Lj6t"

    dash = await rich.ok("GET", "/seller/dashboard", SELLER_ID)
    assert (dash["balance"], dash["payout_reserved"], dash["withdrawn_total"]) == (2000, 3000, 0)
    stats = await rich.ok("GET", "/admin/stats", ADMIN_ID)
    assert stats["payouts_pending"] == 3 and stats["payouts_pending_sum"] == 3000

    # Админ: взять → выплачено; отклонить → деньги вернулись.
    taken = await rich.ok("POST", f"/admin/payouts/{p1['id']}/take", ADMIN_ID)
    assert taken["status"] == "processing" and taken["seller"] == {"id": sid, "display_name": "Продавец"}
    assert taken["user"]["id"] == SELLER_ID and taken["seller_available"] == 2000
    paid = await rich.ok("POST", f"/admin/payouts/{p1['id']}/paid", ADMIN_ID, json_body={"tx_ref": "OP-123"})
    assert paid["status"] == "paid" and paid["tx_ref"] == "OP-123" and paid["processed_at"]
    rejected = await rich.ok("POST", f"/admin/payouts/{p2['id']}/reject", ADMIN_ID,
                             json_body={"note": "Банк не принял перевод"})
    assert rejected["status"] == "rejected" and rejected["note"] == "Банк не принял перевод"
    dash = await rich.ok("GET", "/seller/dashboard", SELLER_ID)
    assert (dash["balance"], dash["payout_reserved"], dash["withdrawn_total"]) == (3000, 500, 1500)

    # Повторные переходы запрещены.
    for action, body in (("take", None), ("paid", {}), ("reject", {"note": "ещё раз"})):
        resp = await rich.req("POST", f"/admin/payouts/{p1['id']}/{action}", ADMIN_ID, json_body=body)
        assert resp.status == 409
    assert (await rich.req("POST", f"/admin/payouts/{p2['id']}/paid", ADMIN_ID, json_body={})).status == 409

    # Продавцу пришли уведомления без реквизитов.
    texts = [m["text"] for m in rich.tg.messages_to(SELLER_ID)]
    assert "Выплата отправлена: 1 500 ₽. Номер операции: OP-123." in texts
    assert "Заявка на вывод 1 000 ₽ отклонена: Банк не принял перевод. Сумма снова доступна для вывода." in texts
    admin_msgs = rich.tg.messages_to(ADMIN_ID)
    new = [m for m in admin_msgs if m["text"].startswith("Новая заявка на вывод")]
    assert [m["text"] for m in new] == ["Новая заявка на вывод: 1 500 ₽, карта.",
                                        "Новая заявка на вывод: 1 000 ₽, СБП.",
                                        "Новая заявка на вывод: 500 ₽, USDT TRC-20."]
    button = new[0]["reply_markup"]["inline_keyboard"][0][0]
    assert button["web_app"]["url"].endswith("#/admin/payouts")

    listed = await rich.ok("GET", "/seller/payouts", SELLER_ID)
    assert [i["status"] for i in listed["items"]] == ["pending", "rejected", "paid"]
    only = await rich.ok("GET", "/admin/payouts?status=rejected", ADMIN_ID)
    assert [i["id"] for i in only["items"]] == [p2["id"]]
    assert (await rich.req("GET", "/admin/payouts?status=nope", ADMIN_ID)).status == 422
    actions = [r[0] for r in rich.db("SELECT action FROM audit WHERE action LIKE 'payout.%' ORDER BY id")]
    assert actions == ["payout.create"] * 3 + ["payout.take", "payout.paid", "payout.reject"]


async def test_min_max_and_insufficient(rich):
    resp = await rich.req("POST", "/seller/payouts", SELLER_ID, json_body=card_body(499))
    assert resp.status == 422 and "Минимальная сумма" in (await resp.json())["error"]["message"]
    resp = await rich.req("POST", "/seller/payouts", SELLER_ID, json_body=card_body(5001))
    body = await resp.json()
    assert resp.status == 409 and body["error"]["code"] == "insufficient_balance"
    for _ in range(3):
        await rich.ok("POST", "/seller/payouts", SELLER_ID, json_body=card_body(500))
    resp = await rich.req("POST", "/seller/payouts", SELLER_ID, json_body=card_body(500))
    assert resp.status == 409 and (await resp.json())["error"]["code"] == "too_many_payouts"
    for bad in ({**card_body(), "amount": "1000"}, {**card_body(), "amount": 10.5}, {**card_body(), "extra": 1}):
        assert (await rich.req("POST", "/seller/payouts", SELLER_ID, json_body=bad)).status == 422


async def test_payout_min_from_config(make_env):
    env = await make_env(payout_min=1000)
    await env.make_seller()
    sid = (await env.ok("GET", "/me", SELLER_ID))["seller_id"]
    grant(env, sid, 3000)
    assert (await env.req("POST", "/seller/payouts", SELLER_ID, json_body=card_body(999))).status == 422
    assert (await env.ok("GET", "/seller/payouts/options", SELLER_ID))["min_amount"] == 1000


async def test_create_rate_limit(rich):
    rich.ctx.cfg = replace(rich.ctx.cfg, payout_max_pending=50)
    for _ in range(5):
        p = await rich.ok("POST", "/seller/payouts", SELLER_ID, json_body=card_body(500))
        await rich.ok("POST", f"/seller/payouts/{p['id']}/cancel", SELLER_ID)
    resp = await rich.req("POST", "/seller/payouts", SELLER_ID, json_body=card_body(500))
    assert resp.status == 429 and "Retry-After" in resp.headers


async def test_concurrent_requests_cannot_overspend(make_env):
    env = await make_env(payout_max_pending=50, payouts_per_hour=100)
    await env.make_seller()
    sid = (await env.ok("GET", "/me", SELLER_ID))["seller_id"]
    grant(env, sid, 3000)
    results = await asyncio.gather(*[
        env.req("POST", "/seller/payouts", SELLER_ID, json_body=card_body(700)) for _ in range(10)])
    statuses = sorted(r.status for r in results)
    assert statuses.count(200) == 4 and statuses.count(409) == 6
    reserved = env.db("SELECT SUM(amount) FROM payouts WHERE status = 'pending'")[0][0]
    assert reserved == 2800
    dash = await env.ok("GET", "/seller/dashboard", SELLER_ID)
    assert dash["balance"] == 200 and dash["payout_reserved"] == 2800


async def test_validation_messages_via_api(rich):
    cases = [
        ({"method": "card", "amount": 1000, "card": {"number": "4242 4242 4242 4241"}}, "Проверьте номер карты"),
        ({"method": "sbp", "amount": 1000, "sbp": {"phone": "+7916", "bank_id": SBER, "recipient": "Иван"}},
         "Проверьте номер телефона"),
        ({"method": "sbp", "amount": 1000, "sbp": {"phone": "+79161234567", "bank_id": "000000000000",
                                                   "recipient": "Иван"}}, "Выберите банк из списка"),
        (crypto_body(address=TRC20[:-1] + "u"), "Адрес не похож на USDT TRC-20"),
        (crypto_body("USDT_TON", TRC20), "Адрес не похож на кошелёк TON"),
        (crypto_body("BTC", TON_EQ), "Адрес не похож на Bitcoin"),
        (crypto_body("DOGE", TRC20), "Выберите сеть"),
        ({"method": "card", "amount": 1000}, "Введите номер карты"),
        ({"method": "card", "amount": 1000, "sbp": sbp_body()["sbp"]}, "Введите номер карты"),
        ({**card_body(), "saved_destination_id": "pdst_x"}, "Выберите сохранённые реквизиты или введите новые"),
    ]
    for body, message in cases:
        resp = await rich.req("POST", "/seller/payouts", SELLER_ID, json_body=body)
        assert resp.status == 422, body
        assert (await resp.json())["error"]["message"] == message
    ok = await rich.ok("POST", "/seller/payouts", SELLER_ID,
                       json_body={"method": "crypto", "amount": 500,
                                  "crypto": {"network": "USDT_TON", "address": TON_USDT_MASTER, "memo": "42"}})
    assert ok["network"] == "USDT_TON"


async def test_saved_destinations(rich):
    rich.ctx.cfg = replace(rich.ctx.cfg, payout_max_pending=10, payouts_per_hour=50)
    await rich.ok("POST", "/seller/payouts", SELLER_ID, json_body=card_body(500))
    await rich.ok("POST", "/seller/payouts", SELLER_ID, json_body=card_body(500, card={"number": CARD_DIGITS}))
    await rich.ok("POST", "/seller/payouts", SELLER_ID, json_body=sbp_body(500, save=False))
    saved = (await rich.ok("GET", "/seller/payouts/options", SELLER_ID))["saved"]
    assert len(saved) == 1 and saved[0]["label"] == "Карта •••• 4242" and saved[0]["method"] == "card"
    assert set(saved[0]) == {"id", "method", "label", "last_used_at"}
    # Хеш реквизитов — ключевой HMAC, не голый sha256 номера карты; шифротекст без открытого номера.
    import hashlib
    row = rich.db("SELECT dest_hash, details_enc FROM payout_destinations")[0]
    assert row[0] != hashlib.sha256(CARD_DIGITS.encode()).hexdigest() and CARD_DIGITS.encode() not in row[1]
    assert all(CARD_DIGITS.encode() not in r[0] for r in rich.db("SELECT details_enc FROM payouts"))

    reuse = await rich.ok("POST", "/seller/payouts", SELLER_ID,
                          json_body={"method": "card", "amount": 600, "saved_destination_id": saved[0]["id"]})
    assert reuse["destination_label"] == "Карта •••• 4242"
    details = await rich.ok("POST", f"/admin/payouts/{reuse['id']}/details", ADMIN_ID)
    # Последние введённые данные (без имени владельца) заменили сохранённые.
    assert details == {"payout_id": reuse["id"], "method": "card", "card_number": CARD_DIGITS}
    # Метод не совпадает → 422; чужой продавец → 404.
    resp = await rich.req("POST", "/seller/payouts", SELLER_ID,
                          json_body={"method": "sbp", "amount": 500, "saved_destination_id": saved[0]["id"]})
    assert resp.status == 422
    await rich.make_seller(SELLER2_ID, "Второй")
    sid2 = (await rich.ok("GET", "/me", SELLER2_ID))["seller_id"]
    grant(rich, sid2, 5000)
    resp = await rich.req("POST", "/seller/payouts", SELLER2_ID,
                          json_body={"method": "card", "amount": 500, "saved_destination_id": saved[0]["id"]})
    assert resp.status == 404
    assert (await rich.req("DELETE", f"/seller/payouts/saved/{saved[0]['id']}", SELLER2_ID)).status == 404

    assert await rich.ok("DELETE", f"/seller/payouts/saved/{saved[0]['id']}", SELLER_ID) == {"ok": True}
    assert (await rich.ok("GET", "/seller/payouts/options", SELLER_ID))["saved"] == []
    assert rich.db("SELECT deleted FROM payout_destinations")[0][0] == 1
    assert (await rich.req("DELETE", f"/seller/payouts/saved/{saved[0]['id']}", SELLER_ID)).status == 404
    resp = await rich.req("POST", "/seller/payouts", SELLER_ID,
                          json_body={"method": "card", "amount": 500, "saved_destination_id": saved[0]["id"]})
    assert resp.status == 404
    # Удаление сохранённых не ломает заявку: у неё своя копия.
    assert (await rich.ok("POST", f"/admin/payouts/{reuse['id']}/details", ADMIN_ID))["card_number"] == CARD_DIGITS


async def test_ownership_and_roles(rich):
    p = await rich.ok("POST", "/seller/payouts", SELLER_ID, json_body=card_body(1000))
    await rich.make_seller(SELLER2_ID, "Второй")
    assert (await rich.ok("GET", "/seller/payouts", SELLER2_ID))["items"] == []
    assert (await rich.req("POST", f"/seller/payouts/{p['id']}/cancel", SELLER2_ID)).status == 404
    for user in (BUYER_ID, SELLER_ID):
        assert (await rich.req("GET", "/admin/payouts", user)).status == 403
        for action in ("details", "take", "paid"):
            assert (await rich.req("POST", f"/admin/payouts/{p['id']}/{action}", user, json_body={})).status == 403
    for path in ("/seller/payouts", "/seller/payouts/options"):
        assert (await rich.req("GET", path, BUYER_ID)).status == 403
    assert (await rich.req("POST", "/seller/payouts", BUYER_ID, json_body=card_body())).status == 403
    assert (await rich.req("POST", "/admin/payouts/pay_nope/take", ADMIN_ID)).status == 404


async def test_cancel_only_pending(rich):
    p = await rich.ok("POST", "/seller/payouts", SELLER_ID, json_body=card_body(1000))
    cancelled = await rich.ok("POST", f"/seller/payouts/{p['id']}/cancel", SELLER_ID)
    assert cancelled["status"] == "cancelled" and cancelled["processed_at"]
    assert (await rich.ok("GET", "/seller/dashboard", SELLER_ID))["balance"] == 5000
    assert (await rich.req("POST", f"/seller/payouts/{p['id']}/cancel", SELLER_ID)).status == 409
    assert (await rich.req("POST", f"/admin/payouts/{p['id']}/take", ADMIN_ID)).status == 409
    p2 = await rich.ok("POST", "/seller/payouts", SELLER_ID, json_body=card_body(1000))
    await rich.ok("POST", f"/admin/payouts/{p2['id']}/take", ADMIN_ID)
    resp = await rich.req("POST", f"/seller/payouts/{p2['id']}/cancel", SELLER_ID)
    assert resp.status == 409 and (await resp.json())["error"]["code"] == "invalid_transition"
    resp = await rich.req("POST", f"/admin/payouts/{p2['id']}/reject", ADMIN_ID, json_body={"note": "no"})
    assert resp.status == 422
    await rich.ok("POST", f"/admin/payouts/{p2['id']}/reject", ADMIN_ID, json_body={"note": "Неверные данные"})
    assert (await rich.ok("GET", "/seller/dashboard", SELLER_ID))["balance"] == 5000


async def test_suspended_and_banned_seller_refused(rich):
    await rich.ok("POST", f"/admin/sellers/{rich.sid}/suspend", ADMIN_ID, json_body={})
    for method, path, body in (("POST", "/seller/payouts", card_body()), ("GET", "/seller/payouts", None),
                               ("GET", "/seller/payouts/options", None)):
        assert (await rich.req(method, path, SELLER_ID, json_body=body)).status == 403
    assert rich.db("SELECT COUNT(*) FROM payouts")[0][0] == 0
    await rich.ok("POST", f"/admin/sellers/{rich.sid}/restore", ADMIN_ID, json_body={})
    await rich.ok("POST", f"/admin/users/{SELLER_ID}/ban", ADMIN_ID, json_body={"note": "тест"})
    resp = await rich.req("POST", "/seller/payouts", SELLER_ID, json_body=card_body())
    assert resp.status == 403 and (await resp.json())["error"]["code"] == "banned"


async def test_idempotent_create(rich):
    key = {"X-Idempotency-Key": "payout-key-0001"}
    first = await rich.ok("POST", "/seller/payouts", SELLER_ID, json_body=card_body(1000), headers=key)
    resp = await rich.req("POST", "/seller/payouts", SELLER_ID, json_body=card_body(1000), headers=key)
    assert resp.status == 200 and resp.headers.get("Idempotent-Replayed") == "true"
    assert (await resp.json())["id"] == first["id"]
    assert rich.db("SELECT COUNT(*) FROM payouts")[0][0] == 1
    resp = await rich.req("POST", "/seller/payouts", SELLER_ID, json_body=card_body(900), headers=key)
    assert resp.status == 409


async def test_details_protected(rich, caplog):
    caplog.set_level(logging.DEBUG, logger="signum_market")
    phone_tail = "9161234567"
    p_card = await rich.ok("POST", "/seller/payouts", SELLER_ID, json_body=card_body(1000))
    p_sbp = await rich.ok("POST", "/seller/payouts", SELLER_ID, json_body=sbp_body(1000))
    p_ton = await rich.ok("POST", "/seller/payouts", SELLER_ID,
                          json_body={"method": "crypto", "amount": 1000,
                                     "crypto": {"network": "TON", "address": TON_EQ, "memo": "memo-777"}})
    key = {"X-Idempotency-Key": "details-key-0001"}
    resp = await rich.req("POST", f"/admin/payouts/{p_sbp['id']}/details", ADMIN_ID, headers=key)
    body = await resp.json()
    assert resp.status == 200 and resp.headers["Cache-Control"] == "no-store"
    assert body == {"payout_id": p_sbp["id"], "method": "sbp", "sbp_phone": "+79161234567", "sbp_bank_id": SBER,
                    "sbp_bank_name": "Сбербанк", "sbp_recipient": "Иван Петров"}
    resp = await rich.req("POST", f"/admin/payouts/{p_sbp['id']}/details", ADMIN_ID, headers=key)
    assert resp.status == 200 and "Idempotent-Replayed" not in resp.headers
    ton = await rich.ok("POST", f"/admin/payouts/{p_ton['id']}/details", ADMIN_ID)
    assert ton == {"payout_id": p_ton["id"], "method": "crypto", "crypto_network": "TON", "crypto_address": TON_EQ,
                   "crypto_memo": "memo-777"}
    await rich.ok("POST", f"/admin/payouts/{p_card['id']}/details", ADMIN_ID)
    views = rich.db("SELECT actor_id, target, details FROM audit WHERE action = 'payout.view_details'")
    assert len(views) == 4 and all(v[0] == ADMIN_ID and v[2] is None for v in views)

    # Списки и ответы продавцу — только маски.
    lists = json.dumps([await rich.ok("GET", "/admin/payouts", ADMIN_ID),
                        await rich.ok("GET", "/seller/payouts", SELLER_ID),
                        await rich.ok("GET", "/seller/payouts/options", SELLER_ID)], ensure_ascii=False)
    await rich.ok("POST", f"/admin/payouts/{p_card['id']}/paid", ADMIN_ID, json_body={})
    await rich.ok("POST", f"/admin/payouts/{p_sbp['id']}/reject", ADMIN_ID, json_body={"note": "Не тот банк"})

    dump = "\n".join(str(tuple(r)) for r in rich.db("SELECT * FROM audit")) + "\n".join(
        str(tuple(r)) for r in rich.db("SELECT * FROM idempotency"))
    texts = "\n".join(m["text"] + json.dumps(m.get("reply_markup", {})) for m in rich.tg.by_method("sendMessage"))
    everything = dump + texts + caplog.text + lists
    for secret in (CARD_DIGITS, "4242 4242", phone_tail, "Иван Петров", "Ivan Petrov", TON_EQ, "memo-777"):
        assert secret not in everything, secret


async def test_details_rate_limit(make_env):
    from signum_market.config import RateLimit

    env = await make_env(rate_limits=RateLimits(payout_details=RateLimit(2, 3600)))
    await env.make_seller()
    grant(env, (await env.ok("GET", "/me", SELLER_ID))["seller_id"], 5000)
    p = await env.ok("POST", "/seller/payouts", SELLER_ID, json_body=card_body())
    for _ in range(2):
        await env.ok("POST", f"/admin/payouts/{p['id']}/details", ADMIN_ID)
    assert (await env.req("POST", f"/admin/payouts/{p['id']}/details", ADMIN_ID)).status == 429


async def test_swapped_ciphertext_fails_closed(rich):
    a = await rich.ok("POST", "/seller/payouts", SELLER_ID, json_body=card_body(1000))
    b = await rich.ok("POST", "/seller/payouts", SELLER_ID, json_body=sbp_body(1000))
    conn = sqlite3.connect(rich.ctx.cfg.db_path)
    blob = conn.execute("SELECT details_enc FROM payouts WHERE id = ?", (a["id"],)).fetchone()[0]
    conn.execute("UPDATE payouts SET details_enc = ? WHERE id = ?", (blob, b["id"]))
    conn.commit()
    conn.close()
    resp = await rich.req("POST", f"/admin/payouts/{b['id']}/details", ADMIN_ID)
    assert resp.status == 500


async def test_dev_seed_payouts(make_env):
    env = await make_env(seed_demo=True)
    rows = env.db("SELECT seller_id, status FROM payouts ORDER BY id")
    assert {r[1] for r in rows} == {"paid", "pending", "processing", "rejected"}
    items = (await env.ok("GET", "/admin/payouts", ADMIN_ID))["items"]
    assert all(i["seller_available"] >= 0 for i in items)
    details = await env.ok("POST", "/admin/payouts/pay_demo_02/details", ADMIN_ID)
    assert details["sbp_bank_name"] == "Сбербанк"


async def test_rotate_key_reencrypts_payouts(rich):
    import os

    sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
    import rotate_key
    from signum_market.crypto import Cipher
    from signum_market import payouts

    p = await rich.ok("POST", "/seller/payouts", SELLER_ID, json_body=card_body(1000))
    new = Cipher(os.urandom(32))
    conn = sqlite3.connect(rich.ctx.cfg.db_path, isolation_level=None)
    conn.execute("BEGIN")
    stats = rotate_key.rotate(conn, rich.ctx.cipher, new)
    conn.execute("COMMIT")
    assert stats["payouts"] == 2
    blob, = conn.execute("SELECT details_enc FROM payouts WHERE id = ?", (p["id"],)).fetchone()
    assert payouts.decrypt_destination(new, p["id"], blob)["number"] == CARD_DIGITS
    digest, = conn.execute("SELECT dest_hash FROM payout_destinations").fetchone()
    assert digest == payouts.destination_hash(new, pv.normalize_card(CARD))
    conn.close()


# ── tools/update_sbp_banks.py ───────────────────────────────────────────────

def _tool():
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
    import update_sbp_banks
    return update_sbp_banks


def test_update_sbp_banks_parse_and_write(tmp_path):
    tool = _tool()
    entries = [{"bankName": "Сбербанк", "schema": "bank100000000111", "logoURL": "x"},
               {"bankName": "Т-\u0007Банк", "schema": "bank100000000004", "previousNames": ["Тинькофф Банк"]},
               {"bankName": "Дубль", "schema": "bank100000000111"},
               {"bankName": "Плохой id", "schema": "bank123"},
               {"bankName": "x" * 200, "id": "100000000999"}]
    entries += [{"bankName": f"Банк {i}", "schema": f"bank2{i:011d}"} for i in range(60)]
    src = tmp_path / "c2b.json"
    src.write_text(json.dumps({"version": "1.0", "dictionary": entries}, ensure_ascii=False), encoding="utf-8")
    out = tmp_path / "banks.json"
    out.write_text(json.dumps({"updated_at": "x", "banks": [{"id": "100000000004", "name": "Т-Банк",
                                                             "aliases": ["Тинькофф"]}]}), encoding="utf-8")
    assert tool.main(["--from", str(src), "--out", str(out)]) == 0
    data = json.loads(out.read_text(encoding="utf-8"))
    banks = data["banks"]
    assert banks[0] == {"id": "100000000111", "name": "Сбербанк"}
    assert banks[1] == {"id": "100000000004", "name": "Т- Банк", "aliases": ["Тинькофф Банк", "Тинькофф"]}
    assert len(banks[2]["name"]) == 80 and len(banks) == 63 and data["updated_at"].endswith("Z")
    assert all(len(b["id"]) == 12 for b in banks)


def test_update_sbp_banks_refuses_short_list(tmp_path):
    tool = _tool()
    src = tmp_path / "c2b.json"
    src.write_text(json.dumps({"dictionary": [{"bankName": "Один", "schema": "bank100000000111"}]}),
                   encoding="utf-8")
    out = tmp_path / "banks.json"
    out.write_text("keep", encoding="utf-8")
    assert tool.main(["--from", str(src), "--out", str(out)]) == 1
    assert out.read_text(encoding="utf-8") == "keep"
    (tmp_path / "bad.json").write_text("not json", encoding="utf-8")
    assert tool.main(["--from", str(tmp_path / "bad.json"), "--out", str(out)]) == 1
