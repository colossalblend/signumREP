from __future__ import annotations

from signum_market import tasks

from conftest import ADMIN_ID, BUYER_ID, DEVICE, OTHER_BUYER_ID, SELLER_ID, TBANK_STORE_ID, VK_STORE_ID


async def test_catalog_sellers_strip_and_app_detail(market):
    catalog = await market.ok("GET", "/catalog")
    ids = [i["id"] for i in catalog["items"]]
    assert {"vk", "tbank", "sber", "alfa", "vtb", "happ", "max", "vk-music", "vk-video"} <= set(ids)
    vk = next(i for i in catalog["items"] if i["id"] == "vk")
    assert vk["offers_count"] == 0 and vk["min_price"] is None and vk["best_rating"] is None
    assert "hidden" not in vk
    assert catalog["sellers"] == []
    assert catalog["categories"][0]["id"] == "all"

    offer = await market.make_offer(price=120)
    await market.sell(offer["account_id"], TBANK_STORE_ID, 300)
    catalog = await market.ok("GET", "/catalog?query=вконт")
    assert [i["id"] for i in catalog["items"]] == ["vk"]
    assert catalog["items"][0]["min_price"] == 120 and catalog["items"][0]["best_rating"] == 4.0
    seller = catalog["sellers"][0]
    assert seller["display_name"] == "Продавец" and seller["apps"] == 2 and seller["min_price"] == 120
    assert set(seller) == {"id", "display_name", "rating", "sales", "joined_at", "verified", "apps", "min_price"}
    by_seller = await market.ok("GET", f"/catalog?seller={seller['id']}")
    assert {i["id"] for i in by_seller["items"]} == {"vk", "tbank"}
    assert (await market.req("GET", "/catalog?sort=bogus")).status == 422

    detail = await market.ok("GET", "/apps/vk")
    assert detail["min_ios"] == "15.0" and detail["description"]
    assert detail["offers"] == [{"id": offer["id"], "app_id": "vk", "price": 120, "storefront": "RU",
                                 "seller": detail["offers"][0]["seller"]}]
    assert (await market.req("GET", "/apps/nope")).status == 404


async def test_me_device_and_device_catalog(env):
    me = await env.ok("GET", "/me")
    assert me["currency"] == "RUB" and me["bot_username"] == "signum_test_bot" and "device" not in me
    devices = await env.ok("GET", "/devices")
    assert devices["models"][0].startswith("iPhone 18") and devices["ios_versions"][0].startswith("27.")
    assert "iPhone 17" in devices["models"] and "26.0" in devices["ios_versions"] and "18.1" in devices["ios_versions"]
    me = await env.ok("PUT", "/me/device", json_body={"model": "iPhone 13", "ios": "17.5"})
    assert me["device"] == {"model": "iPhone 13", "ios": "17.5"}
    assert (await env.req("PUT", "/me/device", json_body={"model": "iPhone", "ios": "abc"})).status == 422


async def test_device_min_ios_checked(market):
    offer = await market.make_offer()
    await market.ok("PATCH", "/admin/apps/vk", ADMIN_ID, json_body={"min_ios": "17.0"})
    resp = await market.req("POST", "/orders", json_body={"offer_id": offer["id"],
                                                          "device": {"model": "iPhone 8", "ios": "16.7"}})
    body = await resp.json()
    assert resp.status == 422 and body["error"]["code"] == "ios_too_old"
    assert "17.0" in body["error"]["message"]
    assert (await market.ok("GET", "/me"))["device"] == {"model": "iPhone 8", "ios": "16.7"}
    created = await market.create_order(offer["id"], device={"model": "iPhone 15", "ios": "17.0"})
    assert created["order"]["device"] == {"model": "iPhone 15", "ios": "17.0"}


async def test_full_happy_path_dev_mark_paid(market):
    offer = await market.make_offer(price=200, password="P@ss-word-1")
    created = await market.create_order(offer["id"])
    order = created["order"]
    assert created["payment_kind"] == "redirect"
    assert created["payment_url"].startswith("https://yoomoney.ru/")
    assert order["status"] == "pending_payment" and order["price"] == 200 and order["currency"] == "RUB"
    assert order["device"] == DEVICE and order["pay_until"] > order["created_at"]
    assert order["revealed"] is False and order["twofa_requests_left"] == 5
    request = market.yk.requests[0]
    assert request[0] == "POST" and request[3]  # Idempotence-Key
    assert request[2]["capture"] is True and request[2]["amount"] == {"value": "200.00", "currency": "RUB"}
    assert request[2]["confirmation"] == {"type": "redirect",
                                          "return_url": f"https://t.me/signum_test_bot?start={order['id']}"}
    assert request[2]["metadata"] == {"order_id": order["id"]}

    resp = await market.req("POST", f"/orders/{order['id']}/reveal")
    assert resp.status == 409 and (await resp.json())["error"]["code"] == "not_paid"
    assert (await market.req("POST", f"/orders/{order['id']}/2fa")).status == 409

    paid = await market.ok("POST", f"/dev/orders/{order['id']}/mark-paid")
    assert paid["status"] == "paid" and paid["access_until"] > paid["paid_at"] and "pay_until" not in paid

    creds = await market.ok("POST", f"/orders/{order['id']}/reveal")
    assert creds == {"order_id": order["id"], "apple_id": "seller.mail@icloud.com", "password": "P@ss-word-1",
                     "storefront": "RU", "access_until": paid["access_until"]}
    after = await market.ok("GET", f"/orders/{order['id']}")
    assert after["status"] == "delivered" and after["revealed"] is True

    audit = await market.ok("GET", "/admin/audit?limit=500", ADMIN_ID)
    actions = [e["action"] for e in audit["items"]]
    assert {"order.reveal", "order.paid", "account.add", "account.login"} <= set(actions)
    assert "P@ss-word-1" not in str(audit) and "seller.mail@icloud.com" not in str(audit)

    confirmed = await market.ok("POST", f"/orders/{order['id']}/confirm")
    assert confirmed["status"] == "completed"
    closed = market.tg.messages_to(SELLER_ID)[-1]["text"]
    assert closed.startswith("Заказ закрыт")
    dash = await market.ok("GET", "/seller/dashboard", SELLER_ID)
    assert dash["balance"] == 180 and dash["pending_balance"] == 0 and dash["currency"] == "RUB"
    assert dash["sales_7d"][-1] == 1 and dash["sales_today"] == 1 and dash["seller"]["sales"] == 1
    assert dash["accounts_active"] == 1 and dash["accounts_busy"] == 0 and dash["apps_selling"] == 1
    assert (await market.req("POST", f"/orders/{order['id']}/reveal")).status == 409

    sales = await market.ok("GET", "/seller/orders", SELLER_ID)
    item = sales["items"][0]
    assert item["buyer_label"].startswith("Покупатель #") and item["account_masked"] == "se***@icloud.com"
    apps = await market.ok("GET", f"/seller/accounts/{offer['account_id']}/apps", SELLER_ID)
    vk = next(a for a in apps["items"] if a["app_store_id"] == VK_STORE_ID)
    assert vk["sales"] == 1 and vk["selling"] is True and vk["price"] == 200 and vk["catalog_app_id"] == "vk"


async def test_access_window_autocompletes(market):
    offer, order = await market.paid_order()
    market.clock.advance(24 * 3600 + 1)
    resp = await market.req("POST", f"/orders/{order['id']}/reveal")
    assert resp.status == 409 and (await resp.json())["error"]["code"] == "access_expired"
    result = await tasks.run_once(market.ctx)
    assert result["orders_autocompleted"] == 1
    assert (await market.ok("GET", f"/orders/{order['id']}"))["status"] == "completed"
    assert [a["status"] for a in (await market.ok("GET", "/seller/accounts", SELLER_ID))["items"]] == ["active"]


# ── занятость аккаунта ──────────────────────────────────────────────────────

async def test_account_lock_hides_all_apps_of_account(market):
    offer = await market.make_offer()
    await market.sell(offer["account_id"], TBANK_STORE_ID, 250)
    other = await market.make_offer(apple_id="second.acc@icloud.com", store_id=TBANK_STORE_ID, price=400)

    order = (await market.create_order(offer["id"]))["order"]
    catalog = await market.ok("GET", "/catalog")
    vk = next(i for i in catalog["items"] if i["id"] == "vk")
    tbank = next(i for i in catalog["items"] if i["id"] == "tbank")
    assert vk["offers_count"] == 0 and tbank["offers_count"] == 1 and tbank["min_price"] == 400
    assert catalog["sellers"][0]["apps"] == 1
    assert [o["id"] for o in (await market.ok("GET", "/apps/tbank"))["offers"]] == [other["id"]]
    assert (await market.ok("GET", "/apps/vk"))["offers"] == []

    accounts = {a["id"]: a for a in (await market.ok("GET", "/seller/accounts", SELLER_ID))["items"]}
    assert accounts[offer["account_id"]]["status"] == "busy"
    assert accounts[offer["account_id"]]["busy_until"] == order["pay_until"]
    assert accounts[other["account_id"]]["status"] == "active"

    # Другой покупатель — на любое приложение этого аккаунта — получает account_busy.
    tbank_offer = market.offer_id(offer["account_id"], TBANK_STORE_ID)
    for offer_id in (offer["id"], tbank_offer):
        resp = await market.req("POST", "/orders", OTHER_BUYER_ID, json_body={"offer_id": offer_id, "device": DEVICE})
        assert resp.status == 409 and (await resp.json())["error"]["code"] == "account_busy"
    # Тот же покупатель повторно получает свой неоплаченный заказ.
    again = await market.create_order(offer["id"])
    assert again["order"]["id"] == order["id"] and len(market.yk.payments) == 1

    # Отмена освобождает аккаунт.
    cancelled = await market.ok("POST", f"/orders/{order['id']}/cancel")
    assert cancelled["status"] == "expired"
    assert (await market.ok("GET", "/apps/vk"))["offers"][0]["id"] == offer["id"]
    second = await market.create_order(offer["id"], OTHER_BUYER_ID)
    assert second["order"]["status"] == "pending_payment"

    # Просрочка оплаты (15 минут) тоже освобождает.
    market.clock.advance(15 * 60 + 1)
    assert (await tasks.run_once(market.ctx))["orders_expired"] == 1
    assert (await market.ok("GET", "/apps/vk"))["offers"]


async def test_account_lock_is_atomic_under_concurrency(market):
    import asyncio

    offer = await market.make_offer()
    buyers = [BUYER_ID, OTHER_BUYER_ID, 3002, 3003, 3004]
    responses = await asyncio.gather(*[
        market.req("POST", "/orders", b, json_body={"offer_id": offer["id"], "device": DEVICE}) for b in buyers])
    statuses = sorted(r.status for r in responses)
    assert statuses == [200, 409, 409, 409, 409]
    rows = market.db("SELECT COUNT(*) FROM orders WHERE account_id = ? AND status = 'pending_payment'",
                     (offer["account_id"],))
    assert rows[0][0] == 1


async def test_lock_held_while_paid_and_released_on_refund(market):
    offer, order = await market.paid_order()
    resp = await market.req("POST", "/orders", OTHER_BUYER_ID, json_body={"offer_id": offer["id"], "device": DEVICE})
    assert resp.status == 409
    for method, path, body in (("DELETE", f"/seller/accounts/{offer['account_id']}", None),
                               ("PATCH", f"/seller/accounts/{offer['account_id']}", {"enabled": False}),
                               ("POST", f"/seller/accounts/{offer['account_id']}/password", {"password": "new"})):
        resp = await market.req(method, path, SELLER_ID, json_body=body)
        assert resp.status == 409 and (await resp.json())["error"]["code"] == "account_busy", path
    refunded = await market.ok("POST", f"/admin/orders/{order['id']}/refund", ADMIN_ID, json_body={"note": "тест"})
    assert refunded["status"] == "refunded" and refunded["account_masked"] == "se***@icloud.com"
    await market.create_order(offer["id"], OTHER_BUYER_ID)


async def test_order_creation_rules(market):
    offer = await market.make_offer()
    resp = await market.req("POST", "/orders", SELLER_ID, json_body={"offer_id": offer["id"], "device": DEVICE})
    assert resp.status == 409 and (await resp.json())["error"]["code"] == "own_offer"

    await market.ok("PATCH", f"/seller/accounts/{offer['account_id']}", SELLER_ID, json_body={"enabled": False})
    assert [a["status"] for a in (await market.ok("GET", "/seller/accounts", SELLER_ID))["items"]] == ["disabled"]
    resp = await market.req("POST", "/orders", json_body={"offer_id": offer["id"], "device": DEVICE})
    assert resp.status == 409 and (await resp.json())["error"]["code"] == "offer_unavailable"
    await market.ok("PATCH", f"/seller/accounts/{offer['account_id']}", SELLER_ID, json_body={"enabled": True})

    seller_id = (await market.ok("GET", "/me", SELLER_ID))["seller_id"]
    await market.ok("POST", f"/admin/sellers/{seller_id}/suspend", ADMIN_ID, json_body={"note": "проверка"})
    resp = await market.req("POST", "/orders", json_body={"offer_id": offer["id"], "device": DEVICE})
    assert resp.status == 409
    assert (await market.req("POST", "/seller/accounts", SELLER_ID,
                             json_body={"apple_id": "x.y@icloud.com", "password": "p"})).status == 403
    await market.ok("POST", f"/admin/sellers/{seller_id}/restore", ADMIN_ID, json_body={})

    assert (await market.req("POST", "/orders", json_body={"offer_id": "off_missing", "device": DEVICE})).status == 404
    assert (await market.req("POST", "/orders", json_body={"offer_id": offer["id"]})).status == 422
    assert (await market.req("POST", "/orders", json_body={"offer_id": "bad id!", "device": DEVICE})).status == 422

    await market.ok("PUT", f"/seller/accounts/{offer['account_id']}/apps/{VK_STORE_ID}", SELLER_ID,
                    json_body={"selling": False})
    resp = await market.req("POST", "/orders", json_body={"offer_id": offer["id"], "device": DEVICE})
    assert resp.status == 409


async def test_payment_creation_failure_releases_account(market):
    offer = await market.make_offer()
    market.yk.fail = True
    resp = await market.req("POST", "/orders", json_body={"offer_id": offer["id"], "device": DEVICE})
    assert resp.status == 503
    market.yk.fail = False
    await market.create_order(offer["id"], OTHER_BUYER_ID)


async def test_pay_again_returns_link_or_new_payment(market):
    offer = await market.make_offer()
    created = await market.create_order(offer["id"])
    oid = created["order"]["id"]
    again = await market.ok("POST", f"/orders/{oid}/pay")
    assert again["payment_url"] == created["payment_url"] and len(market.yk.payments) == 1
    market.yk.payments["yk-0001"]["status"] = "canceled"
    fresh = await market.ok("POST", f"/orders/{oid}/pay")
    assert fresh["payment_url"].endswith("yk-0002")
    assert market.db("SELECT payment_id FROM orders WHERE id = ?", (oid,))[0][0] == "yk-0002"
    await market.ok("POST", f"/orders/{oid}/cancel")
    assert (await market.req("POST", f"/orders/{oid}/pay")).status == 409


# ── ЮKassa ──────────────────────────────────────────────────────────────────

async def test_yookassa_webhook_verifies_with_api(market):
    offer = await market.make_offer(price=149)
    order = (await market.create_order(offer["id"]))["order"]
    pid = "yk-0001"

    # Чужой IP — отказ.
    assert (await market.yookassa_webhook(pid, ip="203.0.113.7")).status == 403
    # Тело утверждает «оплачено», но API ЮKassa говорит pending — не верим телу.
    assert (await market.yookassa_webhook(pid)).status == 200
    assert (await market.ok("GET", f"/orders/{order['id']}"))["status"] == "pending_payment"
    # Неизвестный платёж в теле — не ломаемся и ничего не проводим.
    market.yk.payments["yk-x"] = {"id": "yk-x", "status": "succeeded", "amount": {"value": "149.00", "currency": "RUB"},
                                  "metadata": {"order_id": "ord_missing"}, "paid": True}
    assert (await market.yookassa_webhook("yk-x")).status == 200
    assert market.db("SELECT reason FROM orphan_payments WHERE payment_ref = 'yk-x'")[0][0] == "order_not_found"

    market.yk.succeed(pid)
    market.tg.calls.clear()
    assert (await market.yookassa_webhook(pid)).status == 200
    paid = await market.ok("GET", f"/orders/{order['id']}")
    assert paid["status"] == "paid"
    buyer_msg = market.tg.messages_to(BUYER_ID)[-1]
    assert buyer_msg["text"] == "Оплата прошла. Продолжите установку."
    button = buyer_msg["reply_markup"]["inline_keyboard"][0][0]
    assert button["text"] == "Продолжить"
    assert button["web_app"]["url"] == f"https://market.example/#/orders/{order['id']}"
    seller_msg = market.tg.messages_to(SELLER_ID)[-1]["text"]
    assert seller_msg.startswith("Заказ оплачен") and "seller.mail" not in seller_msg

    # Повторное уведомление идемпотентно.
    assert (await market.yookassa_webhook(pid)).status == 200
    assert market.db("SELECT COUNT(*) FROM audit WHERE action = 'order.paid'")[0][0] == 1
    assert (await market.ok("GET", f"/orders/{order['id']}"))["paid_at"] == paid["paid_at"]


async def test_yookassa_amount_mismatch_is_refunded(market):
    offer = await market.make_offer(price=149)
    order = (await market.create_order(offer["id"]))["order"]
    market.yk.succeed("yk-0001", amount={"value": "1.00", "currency": "RUB"})
    await market.yookassa_webhook("yk-0001")
    assert (await market.ok("GET", f"/orders/{order['id']}"))["status"] == "pending_payment"
    assert market.yk.refunds == [{"payment_id": "yk-0001", "amount": {"value": "1.00", "currency": "RUB"}}]


async def test_yookassa_ip_check_can_be_disabled_and_bad_body(make_env):
    env = await make_env(yookassa_ip_check=False)
    assert (await env.yookassa_webhook("yk-0001", event="payment.canceled", ip="203.0.113.7")).status == 200
    bad = await env.yookassa_webhook("x", body={"event": "payment.succeeded", "object": {"id": "../../x"}})
    assert bad.status == 400


# ── бот ─────────────────────────────────────────────────────────────────────

def _start(user: int, text: str) -> dict:
    return {"update_id": 10, "message": {"message_id": 1, "date": 0, "text": text,
                                         "chat": {"id": user, "type": "private"},
                                         "from": {"id": user, "first_name": "x"}}}


async def test_bot_start_and_deep_link(market):
    offer = await market.make_offer()
    order = (await market.create_order(offer["id"]))["order"]

    await market.webhook(_start(BUYER_ID, "/start"))
    welcome = market.tg.messages_to(BUYER_ID)[-1]
    assert welcome["reply_markup"]["inline_keyboard"][0][0] == {
        "text": "Открыть Маркет", "web_app": {"url": "https://market.example/"}}

    # Чужой заказ и мусор — нейтральный ответ.
    for user, text in ((OTHER_BUYER_ID, f"/start {order['id']}"), (BUYER_ID, "/start ../etc"),
                       (BUYER_ID, "/start ord_missing")):
        await market.webhook(_start(user, text))
        assert market.tg.messages_to(user)[-1]["text"] == "Заказ не найден."

    # Своя неоплаченная — «ещё не пришла» и кнопка проверки (сервер сам спросил ЮKassa).
    market.yk.requests.clear()
    await market.webhook(_start(BUYER_ID, f"/start {order['id']}"))
    assert ("GET", "/payments/yk-0001", None, None) in market.yk.requests
    msg = market.tg.messages_to(BUYER_ID)[-1]
    assert msg["text"].startswith("Оплата ещё не пришла")
    rows = msg["reply_markup"]["inline_keyboard"]
    assert rows[0][0]["text"] == "Открыть заказ" and rows[0][0]["web_app"]["url"].endswith(f"#/orders/{order['id']}")
    assert rows[1][0] == {"text": "Проверить ещё раз", "callback_data": f"chk:{order['id']}"}

    # Платёж прошёл, уведомление ЮKassa не пришло — «Проверить ещё раз» проводит его.
    market.yk.succeed("yk-0001")
    callback = {"update_id": 11, "callback_query": {"id": "cb1", "from": {"id": BUYER_ID},
                                                    "data": f"chk:{order['id']}",
                                                    "message": {"chat": {"id": BUYER_ID, "type": "private"}}}}
    await market.webhook(callback)
    assert market.tg.by_method("answerCallbackQuery")[-1]["callback_query_id"] == "cb1"
    texts = [m["text"] for m in market.tg.messages_to(BUYER_ID)]
    assert "Оплата прошла. Продолжите установку." in texts
    assert (await market.ok("GET", f"/orders/{order['id']}"))["status"] == "paid"

    # Чужой callback не раскрывает заказ.
    await market.webhook({**callback, "callback_query": {**callback["callback_query"], "from": {"id": OTHER_BUYER_ID},
                                                         "message": {"chat": {"id": OTHER_BUYER_ID}}}})
    assert market.tg.messages_to(OTHER_BUYER_ID)[-1]["text"] == "Заказ не найден."


def _payment_update(order_id: str, amount: int, payer: int = BUYER_ID, charge: str = "tg_charge_1") -> dict:
    return {"update_id": 1, "message": {
        "message_id": 5, "date": 0, "chat": {"id": payer, "type": "private"}, "from": {"id": payer, "first_name": "x"},
        "successful_payment": {"currency": "XTR", "total_amount": amount, "invoice_payload": order_id,
                               "telegram_payment_charge_id": charge, "provider_payment_charge_id": ""},
    }}


async def test_stars_payment_flow_is_idempotent(make_env):
    env = await make_env(payments="stars")
    await env.make_seller()
    assert (await env.ok("GET", "/me"))["currency"] == "XTR"
    offer = await env.make_offer(price=99)
    created = await env.create_order(offer["id"])
    order = created["order"]
    assert created["payment_kind"] == "stars_invoice" and order["currency"] == "XTR"
    invoice = env.tg.by_method("createInvoiceLink")[0]
    assert invoice["currency"] == "XTR" and invoice["prices"][0]["amount"] == 99

    def pre_checkout(amount: int, payer: int = BUYER_ID, currency: str = "XTR") -> dict:
        return {"update_id": 2, "pre_checkout_query": {"id": "pcq1", "from": {"id": payer}, "currency": currency,
                                                       "total_amount": amount, "invoice_payload": order["id"]}}

    for update, ok in ((pre_checkout(98), False), (pre_checkout(99, payer=OTHER_BUYER_ID), False),
                       (pre_checkout(99, currency="USD"), False), (pre_checkout(99), True)):
        env.tg.calls.clear()
        assert (await env.webhook(update)).status == 200
        answer = env.tg.by_method("answerPreCheckoutQuery")[0]
        assert answer["ok"] is ok and (ok or answer["error_message"])

    await env.webhook(_payment_update(order["id"], 99))
    first = await env.ok("GET", f"/orders/{order['id']}")
    assert first["status"] == "paid"
    assert "Оплата прошла. Продолжите установку." in [m["text"] for m in env.tg.messages_to(BUYER_ID)]
    env.clock.advance(5)
    await env.webhook(_payment_update(order["id"], 99))
    assert (await env.ok("GET", f"/orders/{order['id']}"))["paid_at"] == first["paid_at"]
    assert env.db("SELECT COUNT(*) FROM audit WHERE action = 'order.paid'")[0][0] == 1

    env.tg.calls.clear()
    await env.ok("POST", f"/admin/orders/{order['id']}/refund", ADMIN_ID, json_body={"note": "x"})
    assert env.tg.by_method("refundStarPayment") == [{"user_id": BUYER_ID, "telegram_payment_charge_id": "tg_charge_1"}]


async def test_stars_orphan_payment_refunded(make_env):
    env = await make_env(payments="stars")
    await env.webhook(_payment_update("ord_missing", 50, charge="tg_orphan"))
    assert env.tg.by_method("refundStarPayment") == [{"user_id": BUYER_ID, "telegram_payment_charge_id": "tg_orphan"}]
    assert env.db("SELECT refunded FROM orphan_payments")[0][0] == 1


async def test_late_payment_after_account_taken_is_refunded(market):
    offer = await market.make_offer(price=150)
    first = (await market.create_order(offer["id"]))["order"]
    await market.ok("POST", f"/orders/{first['id']}/cancel")
    await market.create_order(offer["id"], OTHER_BUYER_ID)  # аккаунт занят другим
    market.yk.succeed("yk-0001")
    await market.yookassa_webhook("yk-0001")
    assert (await market.ok("GET", f"/orders/{first['id']}"))["status"] == "expired"
    assert market.yk.refunds and market.yk.refunds[0]["payment_id"] == "yk-0001"


async def test_webhook_secret_required(env):
    update = {"update_id": 1}
    assert (await env.webhook(update, secret=None)).status == 401
    assert (await env.webhook(update, secret="wrong")).status == 401
    assert (await env.webhook(update)).status == 200


async def test_webhook_disabled_without_secret(make_env):
    env = await make_env(webhook_secret="")
    assert (await env.webhook({"update_id": 1}, secret="")).status == 401


async def test_dev_route_absent_in_production(make_env):
    env = await make_env(dev=False)
    resp = await env.req("POST", "/dev/orders/ord_x/mark-paid")
    assert resp.status == 404 and (await resp.json())["error"]["code"] == "not_found"


# ── коды 2FA ────────────────────────────────────────────────────────────────

async def test_twofa_flow(market):
    _, order = await market.paid_order()
    oid = order["id"]
    assert await market.ok("GET", f"/orders/{oid}/2fa") is None

    req = await market.ok("POST", f"/orders/{oid}/2fa")
    assert req["status"] == "waiting" and "code" not in req and req["order_id"] == oid
    note = market.tg.messages_to(SELLER_ID)[-1]
    assert "ВКонтакте" in note["text"] and "S3cret" not in note["text"] and "seller.mail" not in note["text"]
    assert note["reply_markup"]["inline_keyboard"][0][0]["web_app"]["url"] == "https://market.example/#/seller/2fa"

    resp = await market.req("POST", f"/orders/{oid}/2fa")
    assert resp.status == 429 and int(resp.headers["Retry-After"]) >= 1

    pending = await market.ok("GET", "/seller/2fa", SELLER_ID)
    item = pending["items"][0]
    assert item["app_title"] == "ВКонтакте" and item["buyer_label"].startswith("Покупатель #")
    assert item["account_masked"] == "se***@icloud.com" and "code" not in item
    assert (await market.ok("GET", "/seller/dashboard", SELLER_ID))["pending_2fa"] == 1

    for bad in ("12345", "1234567", "12a456", " 123456", 123456):
        assert (await market.req("POST", f"/seller/2fa/{req['id']}", SELLER_ID, json_body={"code": bad})).status == 422
    await market.make_seller(4000, "Другой")
    assert (await market.req("POST", f"/seller/2fa/{req['id']}", 4000, json_body={"code": "111111"})).status == 404

    answered = await market.ok("POST", f"/seller/2fa/{req['id']}", SELLER_ID, json_body={"code": "654321"})
    assert answered["status"] == "answered" and "code" not in answered
    assert all("654321" not in m["text"] for m in market.tg.by_method("sendMessage"))
    assert (await market.req("POST", f"/seller/2fa/{req['id']}", SELLER_ID, json_body={"code": "111111"})).status == 409

    seen = await market.ok("GET", f"/orders/{oid}/2fa")
    assert seen["code"] == "654321" and seen["status"] == "answered" and seen["answered_at"]
    assert b"654321" not in market.db("SELECT code_enc FROM twofa_requests")[0][0]
    assert "654321" not in str(await market.ok("GET", "/admin/audit", ADMIN_ID))

    market.clock.advance(301)
    gone = await market.ok("GET", f"/orders/{oid}/2fa")
    assert gone["status"] == "expired" and "code" not in gone
    await tasks.run_once(market.ctx)
    row = market.db("SELECT status, code_enc FROM twofa_requests")[0]
    assert row["status"] == "expired" and row["code_enc"] is None
    assert (await market.ok("GET", f"/orders/{oid}"))["twofa_requests_left"] == 4


async def test_twofa_limits_and_wait_expiry(market):
    _, order = await market.paid_order()
    oid = order["id"]
    for _ in range(5):
        await market.ok("POST", f"/orders/{oid}/2fa")
        market.clock.advance(61)
    resp = await market.req("POST", f"/orders/{oid}/2fa")
    assert resp.status == 409 and (await resp.json())["error"]["code"] == "twofa_limit"
    assert (await market.ok("GET", f"/orders/{oid}"))["twofa_requests_left"] == 0
    assert len((await market.ok("GET", "/seller/2fa", SELLER_ID))["items"]) == 1
    market.clock.advance(600)
    assert (await market.ok("GET", "/seller/2fa", SELLER_ID))["items"] == []
    await tasks.run_once(market.ctx)
    assert {r[0] for r in market.db("SELECT status FROM twofa_requests")} == {"expired"}


# ── споры и возвраты ────────────────────────────────────────────────────────

async def test_dispute_and_admin_resolution(market):
    offer, order = await market.paid_order()
    oid = order["id"]
    assert (await market.req("POST", f"/orders/{oid}/dispute", json_body={"reason": "коротко"})).status == 422
    disputed = await market.ok("POST", f"/orders/{oid}/dispute",
                               json_body={"reason": "Пароль не подходит, продавец молчит"})
    assert disputed["status"] == "disputed" and disputed["dispute_reason"].startswith("Пароль")
    assert (await market.req("POST", f"/orders/{oid}/confirm")).status == 409
    # Спор держит аккаунт занятым.
    assert (await market.req("POST", "/orders", OTHER_BUYER_ID,
                             json_body={"offer_id": offer["id"], "device": DEVICE})).status == 409

    orders = await market.ok("GET", "/admin/orders?status=disputed", ADMIN_ID)
    assert [o["id"] for o in orders["items"]] == [oid]
    assert orders["items"][0]["buyer"]["id"] == BUYER_ID and orders["items"][0]["seller_name"] == "Продавец"
    stats = await market.ok("GET", "/admin/stats", ADMIN_ID)
    assert stats["disputes_open"] == 1 and stats["revenue_7d"][-1] == 150 and stats["currency"] == "RUB"
    assert stats["accounts"] == 1 and stats["accounts_busy"] == 1

    resolved = await market.ok("POST", f"/admin/orders/{oid}/resolve", ADMIN_ID, json_body={"note": "Проверено"})
    assert resolved["status"] == "completed"
    assert (await market.req("POST", f"/admin/orders/{oid}/resolve", ADMIN_ID, json_body={"note": "x"})).status == 409
    await market.create_order(offer["id"], OTHER_BUYER_ID)


async def test_yookassa_refund_and_failure(market):
    offer = await market.make_offer(price=150)
    order = (await market.create_order(offer["id"]))["order"]
    market.yk.succeed("yk-0001")
    await market.yookassa_webhook("yk-0001")
    market.yk.fail = True
    resp = await market.req("POST", f"/admin/orders/{order['id']}/refund", ADMIN_ID, json_body={"note": "x"})
    assert resp.status == 502
    assert (await market.ok("GET", f"/orders/{order['id']}"))["status"] == "paid"
    market.yk.fail = False
    await market.ok("POST", f"/admin/orders/{order['id']}/refund", ADMIN_ID, json_body={"note": "x"})
    assert market.yk.refunds == [{"payment_id": "yk-0001", "amount": {"value": "150.00", "currency": "RUB"}}]


# ── продавец: заявка и аккаунты ─────────────────────────────────────────────

async def test_seller_application_lifecycle(env):
    assert (await env.req("POST", "/seller/apply", json_body={"display_name": "Я"})).status == 422
    assert await env.ok("GET", "/seller/application") is None
    app = await env.ok("POST", "/seller/apply", json_body={"display_name": "Магазин", "about": "", "contact": "@me"})
    assert app["status"] == "pending" and app["display_name"] == "Магазин"
    assert (await env.ok("GET", "/me"))["seller_status"] == "pending"
    assert (await env.req("GET", "/seller/dashboard")).status == 403
    seller = (await env.ok("GET", "/admin/sellers?status=pending", ADMIN_ID))["items"][0]
    assert seller["user"]["id"] == BUYER_ID and seller["accounts"] == 0 and seller["rating"] == 4.0
    rejected = await env.ok("POST", f"/admin/sellers/{seller['id']}/reject", ADMIN_ID, json_body={"note": "Мало данных"})
    assert rejected["status"] == "rejected" and rejected["note"] == "Мало данных"
    assert (await env.ok("GET", "/seller/application"))["note"] == "Мало данных"
    assert (await env.req("POST", f"/admin/sellers/{seller['id']}/suspend", ADMIN_ID, json_body={})).status == 409
    again = await env.ok("POST", "/seller/apply", json_body={"display_name": "Магазин 2"})
    assert again["status"] == "pending" and "note" not in again
    await env.ok("POST", f"/admin/sellers/{seller['id']}/approve", ADMIN_ID)
    me = await env.ok("GET", "/me")
    assert me["roles"] == ["buyer", "seller"] and me["seller_status"] == "approved"
    assert (await env.req("POST", "/seller/apply", json_body={"display_name": "Ещё"})).status == 409


async def test_account_login_with_code_and_sync(market):
    login = await market.ok("POST", "/seller/accounts", SELLER_ID,
                            json_body={"apple_id": "owner.us@icloud.com", "password": "Pass-1"})
    assert login["needs_code"] is True
    account = login["account"]
    assert account["status"] == "needs_code" and account["apple_id_masked"] == "ow***@icloud.com"
    assert "password" not in str(login)
    bad = await market.req("POST", f"/seller/accounts/{account['id']}/code", SELLER_ID, json_body={"code": "000000"})
    assert bad.status == 422 and (await bad.json())["error"]["code"] == "code_invalid"
    active = await market.ok("POST", f"/seller/accounts/{account['id']}/code", SELLER_ID, json_body={"code": "123456"})
    assert active["status"] == "active" and active["storefront"] == "US" and active["name"]
    assert active["apps_total"] == 10 and active["apps_selling"] == 0 and active["last_sync_at"]
    assert (await market.req("POST", f"/seller/accounts/{account['id']}/code", SELLER_ID,
                             json_body={"code": "123456"})).status == 409

    apps = (await market.ok("GET", f"/seller/accounts/{account['id']}/apps", SELLER_ID))["items"]
    chatgpt = next(a for a in apps if a["bundle_id"] == "com.openai.chat")
    # Новое для площадки приложение добавлено в каталог скрытым.
    admin_apps = (await market.ok("GET", "/admin/apps", ADMIN_ID))["items"]
    added = next(a for a in admin_apps if a["id"] == chatgpt["catalog_app_id"])
    assert added["hidden"] is True
    assert chatgpt["catalog_app_id"] not in [i["id"] for i in (await market.ok("GET", "/catalog"))["items"]]

    assert (await market.req("PUT", f"/seller/accounts/{account['id']}/apps/{VK_STORE_ID}", SELLER_ID,
                             json_body={"selling": True})).status == 422
    assert (await market.req("PUT", f"/seller/accounts/{account['id']}/apps/{VK_STORE_ID}", SELLER_ID,
                             json_body={"selling": True, "price": 0})).status == 422
    assert (await market.req("PUT", f"/seller/accounts/{account['id']}/apps/999999", SELLER_ID,
                             json_body={"selling": False})).status == 404
    sold = await market.sell(account["id"], VK_STORE_ID, 175)
    assert sold == {**sold, "selling": True, "price": 175, "catalog_app_id": "vk", "app_store_id": VK_STORE_ID}
    synced = await market.ok("POST", f"/seller/accounts/{account['id']}/sync", SELLER_ID)
    assert synced["apps_selling"] == 1
    assert (await market.ok("GET", "/apps/vk"))["offers"][0]["storefront"] == "US"

    # Сессия пропала — синхронизация просит войти заново.
    await market.driver.forget(account["id"])
    resp = await market.req("POST", f"/seller/accounts/{account['id']}/sync", SELLER_ID)
    assert resp.status == 409 and (await resp.json())["error"]["code"] == "relogin_required"
    failed = (await market.ok("GET", "/seller/accounts", SELLER_ID))["items"][0]
    assert failed["status"] == "login_failed" and failed["error"]
    assert (await market.ok("GET", "/apps/vk"))["offers"] == []
    relogin = await market.ok("POST", f"/seller/accounts/{account['id']}/password", SELLER_ID,
                              json_body={"password": "Pass-2"})
    assert relogin["needs_code"] is True
    await market.ok("POST", f"/seller/accounts/{account['id']}/code", SELLER_ID, json_body={"code": "123456"})
    assert (await market.ok("GET", "/apps/vk"))["offers"]
    _, order = await market.paid_order(OTHER_BUYER_ID, apple_id="owner.us@icloud.com")
    creds = await market.ok("POST", f"/orders/{order['id']}/reveal", OTHER_BUYER_ID)
    assert creds["password"] == "Pass-2" and creds["apple_id"] == "owner.us@icloud.com"


async def test_auto_publish_makes_new_apps_visible(make_env):
    env = await make_env(auto_publish=True)
    await env.make_seller()
    account = await env.add_account()
    apps = (await env.ok("GET", f"/seller/accounts/{account['id']}/apps", SELLER_ID))["items"]
    app_id = next(a for a in apps if a["bundle_id"] == "com.openai.chat")["catalog_app_id"]
    assert app_id in [i["id"] for i in (await env.ok("GET", "/catalog"))["items"]]


async def test_account_errors_and_attempt_limit(market):
    resp = await market.req("POST", "/seller/accounts", SELLER_ID,
                            json_body={"apple_id": "a.b@icloud.com", "password": "wrong"})
    assert resp.status == 422 and (await resp.json())["error"]["code"] == "login_failed"
    assert (await market.ok("GET", "/seller/accounts", SELLER_ID))["items"] == []
    assert (await market.req("POST", "/seller/accounts", SELLER_ID,
                             json_body={"apple_id": "not-email", "password": "x"})).status == 422
    await market.add_account()  # 2 попытки: вход + код
    dup = await market.req("POST", "/seller/accounts", SELLER_ID,
                           json_body={"apple_id": "Seller.Mail@icloud.com", "password": "x"})
    assert dup.status == 409 and (await dup.json())["error"]["code"] == "account_exists"
    await market.ok("POST", "/seller/accounts", SELLER_ID, json_body={"apple_id": "c.d@icloud.com", "password": "x"})
    await market.ok("POST", "/seller/accounts", SELLER_ID, json_body={"apple_id": "e.f@icloud.com", "password": "x"})
    limited = await market.req("POST", "/seller/accounts", SELLER_ID,
                               json_body={"apple_id": "g.h@icloud.com", "password": "x"})
    assert limited.status == 429 and int(limited.headers["Retry-After"]) > 60
    market.clock.advance(3601)
    await market.ok("POST", "/seller/accounts", SELLER_ID, json_body={"apple_id": "g.h@icloud.com", "password": "x"})


async def test_account_disable_and_delete(market):
    offer = await market.make_offer()
    acc = offer["account_id"]
    disabled = await market.ok("PATCH", f"/seller/accounts/{acc}", SELLER_ID, json_body={"enabled": False})
    assert disabled["status"] == "disabled"
    assert (await market.ok("GET", "/apps/vk"))["offers"] == []
    await market.ok("PATCH", f"/seller/accounts/{acc}", SELLER_ID, json_body={"enabled": True})
    assert (await market.ok("DELETE", f"/seller/accounts/{acc}", SELLER_ID)) == {"ok": True}
    assert (await market.ok("GET", "/seller/accounts", SELLER_ID))["items"] == []
    assert market.db("SELECT credentials_enc FROM apple_accounts WHERE id = ?", (acc,))[0][0] is None
    assert (await market.ok("GET", "/apps/vk"))["offers"] == []
    assert (await market.req("GET", f"/seller/accounts/{acc}/apps", SELLER_ID)).status == 404
    # Тот же Apple ID можно добавить снова после удаления.
    await market.add_account()


async def test_admin_catalog_and_seller_accounts(market):
    created = await market.ok("POST", "/admin/apps", ADMIN_ID, json_body={
        "title": "Госуслуги", "bundle_id": "ru.rostel.gosuslugi", "app_store_id": "1112345678",
        "developer": "Минцифры", "category": "utilities", "color": "#0D4CD3"})
    assert created["hidden"] is False and created["color"] == "#0d4cd3" and created["offers_count"] == 0
    assert created["min_price"] is None
    dup = await market.req("POST", "/admin/apps", ADMIN_ID, json_body={
        "title": "X", "bundle_id": "ru.rostel.gosuslugi", "app_store_id": "123456", "developer": "d",
        "category": "utilities", "color": "#000000"})
    assert dup.status == 409
    hidden = await market.ok("PATCH", f"/admin/apps/{created['id']}", ADMIN_ID, json_body={"hidden": True})
    assert hidden["hidden"] is True
    assert (await market.req("GET", f"/apps/{created['id']}")).status == 404

    offer = await market.make_offer()
    seller_id = (await market.ok("GET", "/me", SELLER_ID))["seller_id"]
    accounts = await market.ok("GET", f"/admin/sellers/{seller_id}/accounts", ADMIN_ID)
    assert [a["id"] for a in accounts["items"]] == [offer["account_id"]]
    assert (await market.ok("GET", "/admin/sellers", ADMIN_ID))["items"][0]["accounts"] == 1
    assert (await market.req("GET", "/admin/sellers/sel_missing/accounts", ADMIN_ID)).status == 404

    users = await market.ok("GET", f"/admin/users?query={BUYER_ID}", ADMIN_ID)
    assert set(users["items"][0]) == {"user", "roles", "banned", "orders", "spent", "created_at"} if users["items"] else True
    audit = await market.ok("GET", "/admin/audit?limit=10", ADMIN_ID)
    assert audit["items"] and (await market.req("GET", "/admin/audit?limit=0", ADMIN_ID)).status == 422
