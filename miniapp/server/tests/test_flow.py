from __future__ import annotations

from signum_market import tasks

from conftest import ADMIN_ID, BUYER_ID, OTHER_BUYER_ID, SELLER_ID


async def test_catalog_and_app_detail(market):
    catalog = await market.ok("GET", "/catalog")
    ids = [i["id"] for i in catalog["items"]]
    assert {"vk", "tbank", "sber", "alfa", "vtb", "happ", "max", "vk-music", "vk-video"} <= set(ids)
    vk = next(i for i in catalog["items"] if i["id"] == "vk")
    assert vk["offers_count"] == 0 and vk["min_price_stars"] is None and vk["best_rating"] is None
    assert "hidden" not in vk
    assert catalog["categories"][0]["id"] == "all"

    offer = await market.make_offer(price=120)
    catalog = await market.ok("GET", "/catalog?query=вконт")
    assert [i["id"] for i in catalog["items"]] == ["vk"]
    assert catalog["items"][0]["min_price_stars"] == 120
    assert catalog["items"][0]["best_rating"] == 4.0
    assert (await market.ok("GET", "/catalog?query=564177498"))["items"][0]["id"] == "vk"
    fin = await market.ok("GET", "/catalog?category=finance&sort=price_desc")
    assert {i["category"] for i in fin["items"]} == {"finance"}
    assert (await market.req("GET", "/catalog?sort=bogus")).status == 422

    detail = await market.ok("GET", "/apps/vk")
    assert detail["min_ios"] == "15.0" and detail["description"]
    assert detail["offers"] == [{
        "id": offer["id"], "app_id": "vk", "price_stars": 120, "storefront": "US", "slots_left": 5,
        "seller": {"id": detail["offers"][0]["seller"]["id"], "display_name": "Продавец", "rating": 4.0,
                   "sales": 0, "joined_at": detail["offers"][0]["seller"]["joined_at"], "verified": False},
    }]
    assert (await market.req("GET", "/apps/nope")).status == 404


async def test_full_happy_path_dev_mark_paid(market):
    offer = await market.make_offer(price=200, password="P@ss-word-1")
    created = await market.create_order(offer["id"])
    order = created["order"]
    assert order["status"] == "pending_payment"
    assert order["revealed"] is False and order["twofa_requests_left"] == 5
    assert "paid_at" not in order and "access_until" not in order
    assert created["invoice_link"] == f"https://t.me/$invoice-{order['id']}"
    invoice = market.tg.by_method("createInvoiceLink")[0]
    assert invoice["currency"] == "XTR" and invoice["prices"][0]["amount"] == 200 and invoice["payload"] == order["id"]

    # Раскрытие до оплаты запрещено.
    resp = await market.req("POST", f"/orders/{order['id']}/reveal")
    assert resp.status == 409 and (await resp.json())["error"]["code"] == "not_paid"
    assert (await market.req("POST", f"/orders/{order['id']}/2fa")).status == 409

    paid = await market.ok("POST", f"/dev/orders/{order['id']}/mark-paid")
    assert paid["status"] == "paid" and paid["paid_at"] and paid["access_until"] > paid["paid_at"]

    creds = await market.ok("POST", f"/orders/{order['id']}/reveal")
    assert creds == {"order_id": order["id"], "apple_id": "seller.mail@icloud.com", "password": "P@ss-word-1",
                     "storefront": "US", "access_until": paid["access_until"]}
    after = await market.ok("GET", f"/orders/{order['id']}")
    assert after["status"] == "delivered" and after["revealed"] is True
    # Повторное раскрытие в окне доступа работает.
    assert (await market.ok("POST", f"/orders/{order['id']}/reveal"))["password"] == "P@ss-word-1"

    # Журнал: раскрытие записано, секретов нет.
    audit = await market.ok("GET", "/admin/audit?limit=500", ADMIN_ID)
    actions = [e["action"] for e in audit["items"]]
    assert "order.reveal" in actions and "order.paid" in actions and "offer.create" in actions
    dump = str(audit)
    assert "P@ss-word-1" not in dump and "seller.mail@icloud.com" not in dump

    confirmed = await market.ok("POST", f"/orders/{order['id']}/confirm")
    assert confirmed["status"] == "completed"
    dash = await market.ok("GET", "/seller/dashboard", SELLER_ID)
    assert dash["balance_stars"] == 180 and dash["pending_stars"] == 0
    assert dash["commission_percent"] == 10
    assert dash["sales_7d"][-1] == 1 and dash["sales_today"] == 1 and len(dash["sales_7d"]) == 7
    assert dash["seller"]["sales"] == 1 and dash["active_offers"] == 1

    # После завершения раскрытие недоступно.
    assert (await market.req("POST", f"/orders/{order['id']}/reveal")).status == 409

    sales = await market.ok("GET", "/seller/orders", SELLER_ID)
    assert sales["items"][0]["buyer_label"].startswith("Покупатель #")
    assert sales["items"][0]["status"] == "completed"
    offers = await market.ok("GET", "/seller/offers", SELLER_ID)
    assert offers["items"][0]["sales"] == 1 and offers["items"][0]["slots_left"] == 4


async def test_access_window_expires(market):
    _, order = await market.paid_order()
    market.clock.advance(24 * 3600 + 1)
    resp = await market.req("POST", f"/orders/{order['id']}/reveal")
    assert resp.status == 409 and (await resp.json())["error"]["code"] == "access_expired"
    # Через сутки после окна — автозавершение.
    market.clock.advance(24 * 3600)
    await tasks.run_once(market.ctx)
    assert (await market.ok("GET", f"/orders/{order['id']}"))["status"] == "completed"


def _payment_update(order_id: str, amount: int, payer: int = BUYER_ID, charge: str = "tg_charge_1") -> dict:
    return {"update_id": 1, "message": {
        "message_id": 5, "date": 0, "chat": {"id": payer, "type": "private"}, "from": {"id": payer, "first_name": "x"},
        "successful_payment": {"currency": "XTR", "total_amount": amount, "invoice_payload": order_id,
                               "telegram_payment_charge_id": charge, "provider_payment_charge_id": ""},
    }}


async def test_webhook_payment_flow_is_idempotent(market):
    offer = await market.make_offer(price=99)
    order = (await market.create_order(offer["id"]))["order"]

    def pre_checkout(amount: int, payer: int = BUYER_ID, currency: str = "XTR") -> dict:
        return {"update_id": 2, "pre_checkout_query": {"id": "pcq1", "from": {"id": payer}, "currency": currency,
                                                       "total_amount": amount, "invoice_payload": order["id"]}}

    for update, ok in ((pre_checkout(98), False), (pre_checkout(99, payer=OTHER_BUYER_ID), False),
                       (pre_checkout(99, currency="USD"), False), (pre_checkout(99), True)):
        market.tg.calls.clear()
        resp = await market.webhook(update)
        assert resp.status == 200
        answer = market.tg.by_method("answerPreCheckoutQuery")[0]
        assert answer["ok"] is ok
        if not ok:
            assert answer["error_message"]

    resp = await market.webhook(_payment_update(order["id"], 99))
    assert resp.status == 200
    first = await market.ok("GET", f"/orders/{order['id']}")
    assert first["status"] == "paid"

    market.clock.advance(5)
    resp = await market.webhook(_payment_update(order["id"], 99))
    assert resp.status == 200
    second = await market.ok("GET", f"/orders/{order['id']}")
    assert second["paid_at"] == first["paid_at"]
    rows = market.db("SELECT COUNT(*) AS n FROM audit WHERE action = 'order.paid'")
    assert rows[0]["n"] == 1
    assert market.db("SELECT telegram_payment_charge_id FROM orders WHERE id = ?",
                     (order["id"],))[0][0] == "tg_charge_1"
    # Оплаченный заказ больше не проходит pre_checkout.
    market.tg.calls.clear()
    await market.webhook(pre_checkout(99))
    assert market.tg.by_method("answerPreCheckoutQuery")[0]["ok"] is False


async def test_webhook_orphan_payment_refunded(market):
    resp = await market.webhook(_payment_update("ord_missing", 50, charge="tg_orphan"))
    assert resp.status == 200
    refunds = market.tg.by_method("refundStarPayment")
    assert refunds == [{"user_id": BUYER_ID, "telegram_payment_charge_id": "tg_orphan"}]
    assert market.db("SELECT refunded FROM orphan_payments")[0][0] == 1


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
    assert resp.status == 404
    assert (await resp.json())["error"]["code"] == "not_found"


async def test_twofa_flow(market):
    _, order = await market.paid_order()
    oid = order["id"]
    assert await market.ok("GET", f"/orders/{oid}/2fa") is None

    req = await market.ok("POST", f"/orders/{oid}/2fa")
    assert req["status"] == "waiting" and "code" not in req and req["order_id"] == oid
    notes = market.tg.by_method("sendMessage")
    seller_note = [n for n in notes if n["chat_id"] == SELLER_ID][-1]
    assert "ВКонтакте" in seller_note["text"]
    assert "S3cret" not in seller_note["text"] and "seller.mail" not in seller_note["text"]
    assert seller_note["reply_markup"]["inline_keyboard"][0][0]["web_app"]["url"].startswith("https://")

    # Чаще раза в 60 с — нельзя.
    resp = await market.req("POST", f"/orders/{oid}/2fa")
    assert resp.status == 429 and int(resp.headers["Retry-After"]) >= 1

    pending = await market.ok("GET", "/seller/2fa", SELLER_ID)
    assert len(pending["items"]) == 1
    item = pending["items"][0]
    assert item["app_title"] == "ВКонтакте" and item["buyer_label"].startswith("Покупатель #")
    assert "code" not in item
    dash = await market.ok("GET", "/seller/dashboard", SELLER_ID)
    assert dash["pending_2fa"] == 1

    for bad in ("12345", "1234567", "12a456", " 123456", 123456):
        resp = await market.req("POST", f"/seller/2fa/{req['id']}", SELLER_ID, json_body={"code": bad})
        assert resp.status == 422, bad
    # Чужой продавец не видит запрос.
    await market.make_seller(4000, "Другой")
    assert (await market.req("POST", f"/seller/2fa/{req['id']}", 4000, json_body={"code": "111111"})).status == 404

    answered = await market.ok("POST", f"/seller/2fa/{req['id']}", SELLER_ID, json_body={"code": "654321"})
    assert answered["status"] == "answered" and "code" not in answered
    assert all("654321" not in n["text"] for n in market.tg.by_method("sendMessage"))
    # Повторный ответ — конфликт.
    assert (await market.req("POST", f"/seller/2fa/{req['id']}", SELLER_ID, json_body={"code": "111111"})).status == 409

    seen = await market.ok("GET", f"/orders/{oid}/2fa")
    assert seen["code"] == "654321" and seen["status"] == "answered" and seen["answered_at"]
    assert b"654321" not in market.db("SELECT code_enc FROM twofa_requests")[0][0]
    assert "654321" not in str(await market.ok("GET", "/admin/audit", ADMIN_ID))

    # Через 5 минут код исчезает, фоновая задача стирает его из БД.
    market.clock.advance(301)
    gone = await market.ok("GET", f"/orders/{oid}/2fa")
    assert gone["status"] == "expired" and "code" not in gone
    await tasks.run_once(market.ctx)
    row = market.db("SELECT status, code_enc FROM twofa_requests")[0]
    assert row["status"] == "expired" and row["code_enc"] is None

    left = (await market.ok("GET", f"/orders/{oid}"))["twofa_requests_left"]
    assert left == 4


async def test_twofa_limits_and_wait_expiry(market):
    _, order = await market.paid_order()
    oid = order["id"]
    for _ in range(5):
        await market.ok("POST", f"/orders/{oid}/2fa")
        market.clock.advance(61)
    resp = await market.req("POST", f"/orders/{oid}/2fa")
    assert resp.status == 409 and (await resp.json())["error"]["code"] == "twofa_limit"
    assert (await market.ok("GET", f"/orders/{oid}"))["twofa_requests_left"] == 0
    # Только последний запрос ожидает ответа; через 10 минут он истекает.
    assert len((await market.ok("GET", "/seller/2fa", SELLER_ID))["items"]) == 1
    market.clock.advance(600)
    assert (await market.ok("GET", "/seller/2fa", SELLER_ID))["items"] == []
    await tasks.run_once(market.ctx)
    assert {r[0] for r in market.db("SELECT status FROM twofa_requests")} == {"expired"}


async def test_dispute_and_admin_resolution(market):
    _, order = await market.paid_order()
    oid = order["id"]
    resp = await market.req("POST", f"/orders/{oid}/dispute", json_body={"reason": "коротко"})
    assert resp.status == 422
    disputed = await market.ok("POST", f"/orders/{oid}/dispute",
                               json_body={"reason": "Пароль не подходит, продавец молчит"})
    assert disputed["status"] == "disputed" and disputed["dispute_reason"].startswith("Пароль")
    assert (await market.req("POST", f"/orders/{oid}/confirm")).status == 409

    orders = await market.ok("GET", "/admin/orders?status=disputed", ADMIN_ID)
    assert [o["id"] for o in orders["items"]] == [oid]
    assert orders["items"][0]["buyer"]["id"] == BUYER_ID and orders["items"][0]["seller_name"] == "Продавец"
    stats = await market.ok("GET", "/admin/stats", ADMIN_ID)
    assert stats["disputes_open"] == 1 and len(stats["revenue_7d"]) == 7 and stats["revenue_7d"][-1] == 150

    resolved = await market.ok("POST", f"/admin/orders/{oid}/resolve", ADMIN_ID, json_body={"note": "Проверено"})
    assert resolved["status"] == "completed"
    assert (await market.req("POST", f"/admin/orders/{oid}/resolve", ADMIN_ID, json_body={"note": "x"})).status == 409


async def test_admin_refund_calls_telegram_and_releases_slot(market):
    offer = await market.make_offer(slots=1)
    order = (await market.create_order(offer["id"]))["order"]
    await market.webhook(_payment_update(order["id"], 150, charge="tg_charge_refund"))
    resp = await market.req("POST", "/orders", OTHER_BUYER_ID, json_body={"offer_id": offer["id"]})
    assert resp.status == 409 and (await resp.json())["error"]["code"] == "sold_out"

    market.tg.calls.clear()
    refunded = await market.ok("POST", f"/admin/orders/{order['id']}/refund", ADMIN_ID, json_body={"note": "Спор"})
    assert refunded["status"] == "refunded"
    assert market.tg.by_method("refundStarPayment") == [
        {"user_id": BUYER_ID, "telegram_payment_charge_id": "tg_charge_refund"}]
    assert (await market.req("POST", f"/admin/orders/{order['id']}/refund", ADMIN_ID, json_body={})).status == 409
    await market.create_order(offer["id"], OTHER_BUYER_ID)


async def test_refund_failure_keeps_order(market):
    offer = await market.make_offer()
    order = (await market.create_order(offer["id"]))["order"]
    await market.webhook(_payment_update(order["id"], 150, charge="tg_charge_x"))
    market.tg.fail.add("refundStarPayment")
    resp = await market.req("POST", f"/admin/orders/{order['id']}/refund", ADMIN_ID, json_body={"note": "x"})
    assert resp.status == 502
    assert (await market.ok("GET", f"/orders/{order['id']}"))["status"] == "paid"


async def test_slot_reservation_and_release_on_expiry(market):
    offer = await market.make_offer(slots=1)
    first = (await market.create_order(offer["id"]))["order"]
    # Повторный заказ того же предложения тем же покупателем возвращает неоплаченный заказ.
    again = (await market.create_order(offer["id"]))["order"]
    assert again["id"] == first["id"]
    assert (await market.ok("GET", "/apps/vk"))["offers"] == []

    resp = await market.req("POST", "/orders", OTHER_BUYER_ID, json_body={"offer_id": offer["id"]})
    assert resp.status == 409 and (await resp.json())["error"]["code"] == "sold_out"

    market.clock.advance(30 * 60 + 1)
    result = await tasks.run_once(market.ctx)
    assert result["orders_expired"] == 1
    assert (await market.ok("GET", f"/orders/{first['id']}"))["status"] == "expired"
    second = await market.create_order(offer["id"], OTHER_BUYER_ID)
    assert second["order"]["status"] == "pending_payment"


async def test_order_creation_rules(market):
    offer = await market.make_offer()
    resp = await market.req("POST", "/orders", SELLER_ID, json_body={"offer_id": offer["id"]})
    assert resp.status == 409 and (await resp.json())["error"]["code"] == "own_offer"

    await market.ok("PATCH", f"/seller/offers/{offer['id']}", SELLER_ID, json_body={"active": False})
    resp = await market.req("POST", "/orders", json_body={"offer_id": offer["id"]})
    assert resp.status == 409 and (await resp.json())["error"]["code"] == "offer_inactive"
    await market.ok("PATCH", f"/seller/offers/{offer['id']}", SELLER_ID, json_body={"active": True})

    seller_id = (await market.ok("GET", "/me", SELLER_ID))["seller_id"]
    await market.ok("POST", f"/admin/sellers/{seller_id}/suspend", ADMIN_ID, json_body={"note": "проверка"})
    resp = await market.req("POST", "/orders", json_body={"offer_id": offer["id"]})
    assert resp.status == 409 and (await resp.json())["error"]["code"] == "seller_unavailable"
    me = await market.ok("GET", "/me", SELLER_ID)
    assert me["seller_status"] == "suspended"
    assert (await market.req("POST", "/seller/offers", SELLER_ID, json_body={
        "app_id": "tbank", "price_stars": 10, "storefront": "US", "apple_id": "a@b.co", "apple_password": "x",
        "slots": 1})).status == 403
    await market.ok("POST", f"/admin/sellers/{seller_id}/restore", ADMIN_ID, json_body={})

    assert (await market.req("POST", "/orders", json_body={"offer_id": "off_missing"})).status == 404
    assert (await market.req("POST", "/orders", json_body={"offer_id": "bad id!"})).status == 422
    assert (await market.req("POST", "/orders", json_body={})).status == 422

    await market.ok("DELETE", f"/seller/offers/{offer['id']}", SELLER_ID)
    assert (await market.req("POST", "/orders", json_body={"offer_id": offer["id"]})).status == 404


async def test_invoice_failure_releases_slot(market):
    offer = await market.make_offer(slots=1)
    market.tg.fail.add("createInvoiceLink")
    resp = await market.req("POST", "/orders", json_body={"offer_id": offer["id"]})
    assert resp.status == 503
    market.tg.fail.clear()
    await market.create_order(offer["id"])


async def test_seller_offer_management(market):
    offer = await market.make_offer()
    assert offer["slots"] == 5 and offer["active"] is True and offer["app"]["id"] == "vk"
    resp = await market.req("POST", "/seller/offers", SELLER_ID, json_body={
        "app_id": "vk", "price_stars": 10, "storefront": "US", "apple_id": "a@b.co", "apple_password": "x",
        "slots": 1})
    assert resp.status == 409 and (await resp.json())["error"]["code"] == "duplicate_offer"
    bad = {"app_id": "tbank", "price_stars": 0, "storefront": "us", "apple_id": "not-an-email",
           "apple_password": "", "slots": 1001}
    assert (await market.req("POST", "/seller/offers", SELLER_ID, json_body=bad)).status == 422

    patched = await market.ok("PATCH", f"/seller/offers/{offer['id']}", SELLER_ID,
                              json_body={"price_stars": 300, "apple_id": "new.id@icloud.com",
                                         "apple_password": "NewPass-2"})
    assert patched["price_stars"] == 300 and patched["apple_id_masked"] == "ne***@icloud.com"
    assert (await market.req("PATCH", f"/seller/offers/{offer['id']}", SELLER_ID, json_body={})).status == 422
    assert (await market.req("PATCH", f"/seller/offers/{offer['id']}", SELLER_ID,
                             json_body={"slots": None})).status == 422

    created = await market.create_order(offer["id"])
    await market.ok("POST", f"/dev/orders/{created['order']['id']}/mark-paid")
    creds = await market.ok("POST", f"/orders/{created['order']['id']}/reveal")
    assert creds["apple_id"] == "new.id@icloud.com" and creds["password"] == "NewPass-2"

    # Удалённое предложение: данные остаются для оплаченного заказа, затем стираются.
    await market.ok("DELETE", f"/seller/offers/{offer['id']}", SELLER_ID)
    assert (await market.ok("GET", "/seller/offers", SELLER_ID))["items"] == []
    assert (await market.ok("POST", f"/orders/{created['order']['id']}/reveal"))["password"] == "NewPass-2"
    await market.ok("POST", f"/orders/{created['order']['id']}/confirm")
    await tasks.run_once(market.ctx)
    assert market.db("SELECT credentials_enc FROM offers WHERE id = ?", (offer["id"],))[0][0] is None


async def test_seller_application_lifecycle(env):
    resp = await env.req("POST", "/seller/apply", json_body={"display_name": "Я"})
    assert resp.status == 422
    app = await env.ok("POST", "/seller/apply", json_body={"display_name": "Магазин", "about": "", "contact": "@me"})
    assert app["status"] == "pending" and app["display_name"] == "Магазин"
    assert (await env.ok("GET", "/me"))["seller_status"] == "pending"
    assert (await env.req("GET", "/seller/dashboard")).status == 403
    pending = await env.ok("GET", "/admin/sellers?status=pending", ADMIN_ID)
    seller = pending["items"][0]
    assert seller["user"]["id"] == BUYER_ID and seller["offers"] == 0 and seller["rating"] == 4.0
    rejected = await env.ok("POST", f"/admin/sellers/{seller['id']}/reject", ADMIN_ID, json_body={"note": "Мало данных"})
    assert rejected["status"] == "rejected" and rejected["note"] == "Мало данных"
    assert (await env.ok("GET", "/seller/apply"))["note"] == "Мало данных"
    assert (await env.req("POST", f"/admin/sellers/{seller['id']}/suspend", ADMIN_ID, json_body={})).status == 409
    again = await env.ok("POST", "/seller/apply", json_body={"display_name": "Магазин 2"})
    assert again["status"] == "pending" and "note" not in again
    await env.ok("POST", f"/admin/sellers/{seller['id']}/approve", ADMIN_ID)
    me = await env.ok("GET", "/me")
    assert me["roles"] == ["buyer", "seller"] and me["seller_status"] == "approved"
    assert (await env.req("POST", "/seller/apply", json_body={"display_name": "Ещё"})).status == 409


async def test_admin_catalog_management(env):
    created = await env.ok("POST", "/admin/apps", ADMIN_ID, json_body={
        "title": "Госуслуги", "bundle_id": "ru.rostel.gosuslugi", "app_store_id": "1112345678",
        "developer": "Минцифры", "category": "utilities", "color": "#0D4CD3"})
    assert created["hidden"] is False and created["color"] == "#0d4cd3" and created["offers_count"] == 0
    dup = await env.req("POST", "/admin/apps", ADMIN_ID, json_body={
        "title": "X", "bundle_id": "ru.rostel.gosuslugi", "app_store_id": "123456", "developer": "d",
        "category": "utilities", "color": "#000000"})
    assert dup.status == 409
    assert (await env.req("POST", "/admin/apps", ADMIN_ID, json_body={"title": "X"})).status == 422

    hidden = await env.ok("PATCH", f"/admin/apps/{created['id']}", ADMIN_ID, json_body={"hidden": True})
    assert hidden["hidden"] is True
    assert created["id"] not in [i["id"] for i in (await env.ok("GET", "/catalog"))["items"]]
    assert (await env.req("GET", f"/apps/{created['id']}")).status == 404
    admin_list = await env.ok("GET", "/admin/apps", ADMIN_ID)
    assert created["id"] in [i["id"] for i in admin_list["items"]]
    renamed = await env.ok("PATCH", f"/admin/apps/{created['id']}", ADMIN_ID,
                           json_body={"title": "Госуслуги 2", "hidden": False})
    assert renamed["title"] == "Госуслуги 2"

    users = await env.ok("GET", "/admin/users?query=1000", ADMIN_ID)
    assert users["items"][0]["user"]["id"] == ADMIN_ID and "admin" in users["items"][0]["roles"]
    assert (await env.ok("GET", "/admin/users?query=U100", ADMIN_ID))["items"]
    audit = await env.ok("GET", "/admin/audit?limit=10", ADMIN_ID)
    assert audit["items"][0]["action"] == "app.update" and audit["items"][0]["target"] == f"app:{created['id']}"
    assert (await env.req("GET", "/admin/audit?limit=0", ADMIN_ID)).status == 422
