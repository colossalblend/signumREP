"""Клиент API ЮKassa (https://yookassa.ru/developer/api).

Без ключей магазина (только MINIAPP_DEV=1) работает заглушка: ссылка
"dev://pay/<order_id>", платёж всегда в статусе pending (оплату в dev
проводит /dev/orders/{id}/mark-paid).
"""

from __future__ import annotations

import ipaddress
import logging
from dataclasses import dataclass
from typing import Any

import aiohttp

log = logging.getLogger(__name__)

API = "https://api.yookassa.ru/v3"

# Адреса, с которых ЮKassa присылает уведомления (документация ЮKassa).
YOOKASSA_NETWORKS = [ipaddress.ip_network(n) for n in (
    "185.71.76.0/27", "185.71.77.0/27", "77.75.153.0/25", "77.75.156.11/32", "77.75.156.35/32",
    "77.75.154.128/25", "2a02:5180::/32",
)]


def ip_allowed(ip: str) -> bool:
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return False
    if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped:
        addr = addr.ipv4_mapped
    return any(addr in net for net in YOOKASSA_NETWORKS if net.version == addr.version)


class YooKassaError(Exception):
    pass


@dataclass
class Payment:
    id: str
    status: str                  # pending | waiting_for_capture | succeeded | canceled
    amount: int | None           # целые рубли; None — если сумма с копейками/некорректна
    currency: str
    order_id: str | None
    confirmation_url: str | None
    paid: bool

    @staticmethod
    def from_api(data: dict[str, Any]) -> "Payment":
        amount = data.get("amount") or {}
        value = str(amount.get("value", ""))
        rubles: int | None = None
        if value.isascii() and value.replace(".", "", 1).isdigit():
            whole, _, frac = value.partition(".")
            if not frac.strip("0"):
                rubles = int(whole)
        metadata = data.get("metadata") or {}
        confirmation = data.get("confirmation") or {}
        return Payment(
            id=str(data.get("id", "")),
            status=str(data.get("status", "")),
            amount=rubles,
            currency=str(amount.get("currency", "")),
            order_id=str(metadata["order_id"]) if isinstance(metadata, dict) and metadata.get("order_id") else None,
            confirmation_url=confirmation.get("confirmation_url") if isinstance(confirmation, dict) else None,
            paid=bool(data.get("paid")),
        )


class YooKassa:
    def __init__(self, shop_id: str, secret_key: str, timeout: float = 15.0):
        self.shop_id = shop_id
        self.secret_key = secret_key
        self._timeout = aiohttp.ClientTimeout(total=timeout)
        self._session: aiohttp.ClientSession | None = None

    @property
    def is_stub(self) -> bool:
        return not (self.shop_id and self.secret_key)

    async def close(self) -> None:
        if self._session is not None:
            await self._session.close()
            self._session = None

    async def request(self, method: str, path: str, *, json: dict[str, Any] | None = None,
                      idempotence_key: str | None = None) -> dict[str, Any]:
        if self._session is None:
            self._session = aiohttp.ClientSession(
                timeout=self._timeout, auth=aiohttp.BasicAuth(self.shop_id, self.secret_key))
        headers = {"Idempotence-Key": idempotence_key} if idempotence_key else {}
        try:
            async with self._session.request(method, API + path, json=json, headers=headers) as resp:
                data = await resp.json(content_type=None)
                if resp.status >= 400 or not isinstance(data, dict):
                    code = data.get("code") if isinstance(data, dict) else None
                    raise YooKassaError(f"{method} {path}: HTTP {resp.status} {code}")
                return data
        except (aiohttp.ClientError, TimeoutError, ValueError) as exc:
            raise YooKassaError(f"{method} {path}: {type(exc).__name__}") from None

    async def create_payment(self, *, order_id: str, amount: int, description: str, return_url: str,
                             idempotence_key: str) -> Payment:
        if self.is_stub:
            return Payment(id=f"dev_{order_id}", status="pending", amount=amount, currency="RUB",
                           order_id=order_id, confirmation_url=f"dev://pay/{order_id}", paid=False)
        data = await self.request("POST", "/payments", idempotence_key=idempotence_key, json={
            "amount": {"value": f"{amount}.00", "currency": "RUB"},
            "capture": True,
            "confirmation": {"type": "redirect", "return_url": return_url},
            "description": description[:128],
            "metadata": {"order_id": order_id},
        })
        return Payment.from_api(data)

    async def get_payment(self, payment_id: str) -> Payment:
        if self.is_stub:
            return Payment(id=payment_id, status="pending", amount=None, currency="RUB", order_id=None,
                           confirmation_url=None, paid=False)
        return Payment.from_api(await self.request("GET", f"/payments/{payment_id}"))

    async def refund(self, *, payment_id: str, amount: int, idempotence_key: str) -> None:
        if self.is_stub:
            return
        data = await self.request("POST", "/refunds", idempotence_key=idempotence_key, json={
            "payment_id": payment_id, "amount": {"value": f"{amount}.00", "currency": "RUB"},
        })
        if data.get("status") not in ("succeeded", "pending"):
            raise YooKassaError("refund not accepted")
