"""Минимальный клиент Telegram Bot API на aiohttp.

Без BOT_TOKEN (только MINIAPP_DEV=1) клиент работает в режиме заглушки:
createInvoiceLink возвращает "dev://invoice/<order_id>", остальные методы
только пишут в лог (без секретов).
"""

from __future__ import annotations

import asyncio
import logging
import time
from typing import Any

import aiohttp

log = logging.getLogger(__name__)

API_BASE = "https://api.telegram.org"


class TelegramError(Exception):
    def __init__(self, method: str, description: str, error_code: int | None = None,
                 retry_after: float | None = None):
        super().__init__(f"{method}: {error_code} {description}")
        self.method = method
        self.description = description
        self.error_code = error_code
        self.retry_after = retry_after


MAX_RETRY_AFTER = 60.0


class TelegramAPI:
    # Лимиты Bot API: не больше ~1 сообщения в секунду в один чат и ~30 в секунду всего.
    per_chat_interval: float = 1.0
    global_interval: float = 1 / 25

    def __init__(self, token: str | None, public_url: str = "", timeout: float = 15.0):
        self.token = token
        self.public_url = public_url
        self._timeout = aiohttp.ClientTimeout(total=timeout)
        self._session: aiohttp.ClientSession | None = None
        self._chat_locks: dict[int, asyncio.Lock] = {}
        self._chat_next: dict[int, float] = {}
        self._global_lock = asyncio.Lock()
        self._global_next = 0.0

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
            retry_after = None
            params = data.get("parameters") if isinstance(data, dict) else None
            if isinstance(params, dict) and isinstance(params.get("retry_after"), (int, float)):
                retry_after = float(params["retry_after"])
            raise TelegramError(method, description, code, retry_after)
        return data.get("result")

    # ── методы ─────────────────────────────────────────────────────────────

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

    async def set_my_commands(self, commands: list[tuple[str, str]]) -> None:
        """Список команд в меню чата (BotFather). Молча пропускаем в режиме заглушки."""
        if self.is_stub:
            return
        await self.call("setMyCommands", {
            "commands": [{"command": name, "description": description[:256]} for name, description in commands],
        })

    async def notify(self, chat_id: int, text: str, button_text: str | None = None, path: str = "",
                     rows: list[list[dict[str, Any]]] | None = None) -> bool:
        """sendMessage с очередью по чату, ошибки которого не мешают основному действию.

        Сообщения в один чат уходят по порядку и не чаще per_chat_interval; всего — не чаще
        global_interval. На 429 ждём retry_after и пробуем ещё раз; 403 (бот заблокирован) — молча.
        """
        if rows is None:
            rows = [[self.web_app_button(button_text, path)]] if button_text else []
        lock = self._chat_locks.setdefault(chat_id, asyncio.Lock())
        async with lock:
            for attempt in (1, 2):
                await self._wait_turn(chat_id)
                try:
                    await self.send_message(chat_id, text, rows)
                    return True
                except TelegramError as exc:
                    if exc.error_code == 429 and attempt == 1:
                        delay = min(max(exc.retry_after or 1.0, 0.0), MAX_RETRY_AFTER)
                        log.warning("notify rate limited, retry in %.0f s", delay)
                        await asyncio.sleep(delay)
                        continue
                    if exc.error_code == 403:
                        log.info("notify skipped: bot blocked by user")
                    else:
                        log.warning("notify failed: %s", exc.description)
                    return False
                finally:
                    self._chat_next[chat_id] = time.monotonic() + self.per_chat_interval
            return False

    async def _wait_turn(self, chat_id: int) -> None:
        if self.is_stub:
            return
        wait = self._chat_next.get(chat_id, 0.0) - time.monotonic()
        if wait > 0:
            await asyncio.sleep(wait)
        async with self._global_lock:
            now = time.monotonic()
            slot = max(now, self._global_next)
            self._global_next = slot + self.global_interval
        if slot > now:
            await asyncio.sleep(slot - now)
        if len(self._chat_next) > 5000:
            self._forget_idle_chats()

    def _forget_idle_chats(self) -> None:
        now = time.monotonic()
        for chat in [k for k, t in self._chat_next.items() if t < now]:
            self._chat_next.pop(chat, None)
            lock = self._chat_locks.get(chat)
            if lock is not None and not lock.locked():
                self._chat_locks.pop(chat, None)
