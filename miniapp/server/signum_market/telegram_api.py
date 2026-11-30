"""Минимальный клиент Telegram Bot API на aiohttp.

Без BOT_TOKEN (только MINIAPP_DEV=1) клиент работает в режиме заглушки:
createInvoiceLink возвращает "dev://invoice/<order_id>", остальные методы
только пишут в лог (без секретов).
"""

from __future__ import annotations

import logging
from typing import Any

import aiohttp

log = logging.getLogger(__name__)

API_BASE = "https://api.telegram.org"


class TelegramError(Exception):
    def __init__(self, method: str, description: str, error_code: int | None = None):
        super().__init__(f"{method}: {error_code} {description}")
        self.method = method
        self.description = description
        self.error_code = error_code


class TelegramAPI:
    def __init__(self, token: str | None, public_url: str = "", timeout: float = 15.0):
        self.token = token
        self.public_url = public_url
        self._timeout = aiohttp.ClientTimeout(total=timeout)
        self._session: aiohttp.ClientSession | None = None

    @property
    def is_stub(self) -> bool:
        return not self.token

    async def close(self) -> None:
        if self._session is not None:
            await self._session.close()
            self._session = None

    async def call(self, method: str, payload: dict[str, Any]) -> Any:
        if self.is_stub:
            log.info("telegram stub: %s", method)
            return True
        if self._session is None:
            self._session = aiohttp.ClientSession(timeout=self._timeout)
        url = f"{API_BASE}/bot{self.token}/{method}"
        try:
            async with self._session.post(url, json=payload) as resp:
                data = await resp.json(content_type=None)
        except (aiohttp.ClientError, TimeoutError, ValueError) as exc:
            # Не логируем URL — в нём токен.
            raise TelegramError(method, type(exc).__name__) from None
        if not isinstance(data, dict) or not data.get("ok"):
            description = str(data.get("description", "unknown error")) if isinstance(data, dict) else "bad response"
            code = data.get("error_code") if isinstance(data, dict) else None
            raise TelegramError(method, description, code)
        return data.get("result")

    # ── методы ──────────────────────────────────────────────────────────────

    async def create_invoice_link(self, *, order_id: str, title: str, description: str, label: str,
                                  amount: int) -> str:
        if self.is_stub:
            return f"dev://invoice/{order_id}"
        result = await self.call("createInvoiceLink", {
            "title": title[:32],
            "description": description[:255],
            "payload": order_id,
            "currency": "XTR",
            "prices": [{"label": label[:32], "amount": amount}],
        })
        return str(result)

    async def answer_pre_checkout_query(self, query_id: str, ok: bool, error_message: str | None = None) -> None:
        payload: dict[str, Any] = {"pre_checkout_query_id": query_id, "ok": ok}
        if not ok:
            payload["error_message"] = (error_message or "Платёж отклонён")[:200]
        await self.call("answerPreCheckoutQuery", payload)

    async def refund_star_payment(self, user_id: int, telegram_payment_charge_id: str) -> None:
        await self.call("refundStarPayment", {
            "user_id": user_id,
            "telegram_payment_charge_id": telegram_payment_charge_id,
        })

    def web_app_button(self, text: str, path: str = "") -> dict[str, Any] | None:
        """Кнопка, открывающая мини-приложение (только если задан https-адрес)."""
        if not self.public_url.startswith("https://"):
            return None
        return {"text": text, "web_app": {"url": self.public_url + "/" + path.lstrip("/") if path else
                                          self.public_url + "/"}}

    async def send_message(self, chat_id: int, text: str, rows: list[list[dict[str, Any]]] | None = None) -> None:
        payload: dict[str, Any] = {"chat_id": chat_id, "text": text[:4096],
                                   "link_preview_options": {"is_disabled": True}}
        rows = [[b for b in row if b] for row in (rows or [])]
        rows = [row for row in rows if row]
        if rows:
            payload["reply_markup"] = {"inline_keyboard": rows}
        await self.call("sendMessage", payload)

    async def answer_callback_query(self, callback_id: str, text: str | None = None) -> None:
        payload: dict[str, Any] = {"callback_query_id": callback_id}
        if text:
            payload["text"] = text[:200]
        await self.call("answerCallbackQuery", payload)

    async def get_me(self) -> dict[str, Any] | None:
        if self.is_stub:
            return None
        result = await self.call("getMe", {})
        return result if isinstance(result, dict) else None

    async def notify(self, chat_id: int, text: str, button_text: str | None = None, path: str = "",
                     rows: list[list[dict[str, Any]]] | None = None) -> bool:
        """sendMessage, ошибки которого не мешают основному действию."""
        if rows is None:
            rows = [[self.web_app_button(button_text, path)]] if button_text else []
        try:
            await self.send_message(chat_id, text, rows)
            return True
        except TelegramError as exc:
            log.warning("notify failed: %s", exc.description)
            return False
