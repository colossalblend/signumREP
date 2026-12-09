"""RollyPay checkout and authenticated server notifications."""
import hashlib
import hmac
import json
import re
import uuid
from decimal import Decimal, InvalidOperation

import aiohttp
from aiohttp import web

from . import audit, notifications, payments
from .errors import conflict, upstream
from .timeutil import iso

BASE = "https://rollypay.io/api/v1"
IDENTIFIER = re.compile(r"[A-Za-z0-9_-]{1,128}")


async def api(cfg, path, body=None):
    if not cfg.rolly_key:
        raise upstream("Касса RollyPay не настроена")
    headers = {"X-API-Key": cfg.rolly_key, "X-Nonce": str(uuid.uuid4())}
    try:
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=6)) as session:
            async with session.request("POST" if body else "GET", BASE + path, headers=headers,
                                       json=body, allow_redirects=False) as response:
                if response.status not in (200, 201):
                    raise upstream()
                data = await response.json()
                if not isinstance(data, dict):
                    raise upstream()
                return data
    except (TimeoutError, aiohttp.ClientError, ValueError):
        raise upstream() from None


def matches(data, order, currency_key="payment_currency"):
    try:
        return (data.get("order_id") in (order["id"], "marketapp_"+order["id"]) and data.get(currency_key) == order["currency"] == "RUB"
                and Decimal(str(data["amount"])) == order["price"] and data.get("test", False) is False)
    except (KeyError, InvalidOperation, ValueError):
        return False


async def checkout(c, order):
    key = "rolly:" + order["id"]
    if key in c.locks:
        raise conflict("Ссылка на оплату уже создаётся")
    c.locks.add(key)
    try:
        current = await c.db.tx(lambda db: db.execute("SELECT * FROM orders WHERE id=?", (order["id"],)).fetchone())
        if current["status"] != "pending_payment":
            raise conflict("Заказ уже закрыт")
        if current["payment_url"]:
            return "redirect", current["payment_url"]
        payload = dict(amount=f"{order['price']}.00", payment_currency="RUB",
                       order_id="marketapp_"+order["id"], metadata={"source":"marketapp"})
        if c.cfg.dev:
            payload["test"] = True
        data = await api(c.cfg, "/payments", payload)
        pid, url = data.get("payment_id"), data.get("pay_url")
        if (not isinstance(pid,str) or not IDENTIFIER.fullmatch(pid) or not isinstance(url,str)
                or not re.fullmatch(r"https://pay\.rollypay\.io/pay/[A-Za-z0-9_-]+", url)
                or data.get("order_id") != payload["order_id"]
                or not matches({**data, "test":False}, order) or data.get("test",False) is not c.cfg.dev):
            raise upstream()
        saved = await c.db.tx(lambda db: db.execute(
            "UPDATE orders SET payment_url=?, payment_id=?, updated_at=? WHERE id=? AND payment_id IS NULL "
            "AND status='pending_payment'", (url,pid,iso(c.clock.now()),order["id"])).rowcount)
        if not saved:
            raise conflict("Статус заказа изменился")
        return "redirect", url
    finally:
        c.locks.discard(key)


def verify(raw, headers, secret, now):
    stamp = headers.get("X-Timestamp","")
    signature = headers.get("X-Signature","")
    if (not secret or not re.fullmatch("[0-9]{10}",stamp) or abs(now-int(stamp)) > 300
            or not re.fullmatch("[0-9a-f]{64}",signature)):
        raise web.HTTPForbidden()
    expected = hmac.new(secret.encode(),stamp.encode()+b"."+raw,hashlib.sha256).hexdigest()
    if not hmac.compare_digest(signature,expected):
        raise web.HTTPForbidden()
    try:
        data = json.loads(raw)
    except ValueError:
        raise web.HTTPBadRequest() from None
    if not isinstance(data,dict):
        raise web.HTTPBadRequest()
    return data


async def reconcile(c, order, external_id=None):
    pid = order["payment_id"]
    if order["payment_provider"] != "rollypay" or not pid or not IDENTIFIER.fullmatch(pid) or c.cfg.dev:
        return
    data = await api(c.cfg, "/payments/"+pid)
    if (data.get("payment_id") != pid or not matches(data,order)
            or (external_id is not None and data.get("order_id") != external_id)):
        raise upstream("Сведения о платеже не совпали")
    status = data.get("status")
    now = c.clock.now()
    def apply(db):
        current = db.execute("SELECT * FROM orders WHERE id=? AND payment_id=? AND payment_provider='rollypay'",
                             (order["id"],pid)).fetchone()
        if not current or current["status"] == "refunded":
            return
        if status == "paid":
            return payments.apply_payment(db,c.cfg,provider="rollypay",order_id=order["id"],payment_ref=pid,
                                          amount=order["price"],currency="RUB",now=now)
        if status in ("expired","canceled"):
            db.execute("UPDATE orders SET status='expired',updated_at=? WHERE id=? AND status='pending_payment'",
                       (iso(now),order["id"]))
        if status in ("refunded","chargeback"):
            db.execute("UPDATE orders SET status='refunded',refunded_at=?,updated_at=?,access_until=? WHERE id=?",
                       (iso(now),iso(now),iso(now),order["id"]))
            db.execute("UPDATE twofa_requests SET status='expired',code_enc=NULL WHERE order_id=? "
                       "AND status IN ('waiting','answered')",(order["id"],))
            audit.record(db,now,None,"order.refund","order:"+order["id"],"RollyPay "+status)
            return "refunded"
    outcome = await c.db.tx(apply)
    if outcome == "refunded":
        notifications.order_event(c,order["id"],"refunded")
    elif outcome:
        await payments.after_payment(c,outcome,"rollypay",pid,order["price"])


async def callback(c, request):
    data = verify(await request.read(),request.headers,c.cfg.rolly_secret,int(c.clock.now().timestamp()))
    if (data.get("test",False) is not False or request.headers.get("X-Test-Mode","").lower()=="true"
            or c.cfg.dev or data.get("event_type") not in
            ("payment.paid","payment.canceled","payment.expired","payment.refunded","payment.chargeback")):
        return web.Response(text="marketapp:ok")
    order_id = data.get("order_id")
    meta = data.get("metadata") or {}
    if (not isinstance(meta,dict) or meta.get("source","") not in ("","marketapp")
            or meta.get("purchase_key") or not isinstance(order_id,str)
            or not re.fullmatch(r"(?:marketapp_)?ord_[0-9a-f]{16}",order_id)):
        raise web.HTTPForbidden()
    local_id = order_id.removeprefix("marketapp_")
    if not isinstance(data.get("payment_id"),str):
        raise web.HTTPBadRequest()
    order = await c.db.tx(lambda db:db.execute("SELECT * FROM orders WHERE id=? AND payment_provider='rollypay'",
                                                (local_id,)).fetchone())
    if not order:
        raise web.HTTPNotFound()
    if not order["payment_id"] or data.get("payment_id") != order["payment_id"] or not matches(data,order,"currency"):
        raise web.HTTPConflict()
    await reconcile(c,order,order_id)
    return web.Response(text="marketapp:ok")


async def rate(cfg):
    value = (await api(cfg, "/rate")).get("rate")
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{1,6}(?:\.[0-9]{1,8})?", value) or Decimal(value) <= 0:
        raise upstream("Курс RollyPay недоступен")
    return Decimal(value)
