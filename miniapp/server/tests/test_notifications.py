"""Уведомления о смене статусов: получатели, режимы MINIAPP_ADMIN_NOTIFY, ровно один раз, без секретов."""

from __future__ import annotations

import asyncio
import json
import time
from typing import Any

import pytest

from conftest import ADMIN_ID, BUYER_ID, SELLER_ID, Env
from signum_market import tasks
from signum_market.config import Config, ConfigError
from signum_market.telegram_api import TelegramAPI, TelegramError
from test_payouts import TON_EQ, card_body, grant, sbp_body

ADMIN2 = 1001
APPLE_ID = "seller.mail@icloud.com"
PASSWORD = "S3cret-Pass!"
MASKED = "se***@icloud.com"


def texts(env: Env, chat_id: int) -> list[str]:
    return [m["text"] for m in env.tg.messages_to(chat_id)]


def recipients(env: Env) -> set[int]:
    return {m["chat_id"] for m in env.tg.by_method("sendMessage")}


def button_path(msg: dict[str, Any]) -> str:
    return msg["reply_markup"]["inline_keyboard"][0][0]["web_app"]["url"].split("/", 3)[3]


async def two_admins(make_env, mode: str = "important") -> Env:
    env = await make_env(admin_ids=frozenset({ADMIN_ID, ADMIN2}), admin_notify=mode)
    await env.make_seller()
    return env


@pytest.fixture
async def m2(make_env) -> Env:
    return await two_admins(make_env)


# ── заявка продавца ─────────────────────────────────────────────────────────

async def test_seller_application_and_decisions(make_env):
    env = await make_env(admin_ids=frozenset({ADMIN_ID, ADMIN2}))
    await env.ok("POST", "/seller/apply", SELLER_ID,
                 json_body={"display_name": "Лавка", "about": "Тестовый продавец", "contact": "@seller"})
    assert texts(env, ADMIN_ID) == texts(env, ADMIN2) == ["Новая заявка продавца: Лавка."]
    assert texts(env, SELLER_ID) == []
    sid = (await env.ok("GET", "/me", SELLER_ID))["seller_id"]

    env.tg.calls.clear()
    await env.ok("POST", f"/admin/sellers/{sid}/approve", ADMIN_ID, json_body={"note": "Добро пожаловать"})
    assert texts(env, SELLER_ID) == ["Заявка одобрена. Добавьте аккаунт Apple ID в кабинете продавца.\n"
                                     "Комментарий: Добро пожаловать"]
    assert texts(env, ADMIN_ID) == []
    assert texts(env, ADMIN2) == ["Администратор @u1000 одобрил продавца Лавка."]

    for action, seller_text, admin_text in (
        ("suspend", "Кабинет продавца приостановлен", "приостановил продавца Лавка."),
        ("restore", "Кабинет продавца снова работает.", "восстановил продавца Лавка."),
    ):
        env.tg.calls.clear()
        await env.ok("POST", f"/admin/sellers/{sid}/{action}", ADMIN2, json_body={})
        assert texts(env, SELLER_ID)[0].startswith(seller_text)
        assert texts(env, ADMIN2) == []
        assert texts(env, ADMIN_ID) == [f"Администратор @u1001 {admin_text}"]


# ── заказы ──────────────────────────────────────────────────────────────────

async def test_order_happy_path_important(m2):
    offer = await m2.make_offer()
    m2.tg.calls.clear()
    created = await m2.create_order(offer["id"])
    oid = created["order"]["id"]
    assert texts(m2, SELLER_ID) == [f"Новый заказ: «ВКонтакте», 150 ₽. Ждём оплату (15 минут). "
                                    f"Аккаунт {MASKED} скрыт из каталога."]
    assert recipients(m2) == {SELLER_ID}  # админам — только в режиме all

    m2.tg.calls.clear()
    await m2.ok("POST", f"/dev/orders/{oid}/mark-paid")
    assert texts(m2, BUYER_ID) == ["Оплата прошла. Продолжите установку."]
    seller_msg = m2.tg.messages_to(SELLER_ID)
    assert [m["text"] for m in seller_msg] == ["Заказ оплачен: «ВКонтакте», 150 ₽. Покупатель может попросить "
                                               "код — будьте на связи."]
    assert button_path(seller_msg[0]) == "#/seller/orders"
    for admin in (ADMIN_ID, ADMIN2):
        msgs = m2.tg.messages_to(admin)
        assert [m["text"] for m in msgs] == ["Новая продажа: «ВКонтакте», 150 ₽, продавец Продавец."]
        assert button_path(msgs[0]) == "#/admin/orders"

    m2.tg.calls.clear()
    await m2.ok("POST", f"/orders/{oid}/reveal")
    await m2.ok("POST", f"/orders/{oid}/reveal")  # второе раскрытие — без нового сообщения
    assert texts(m2, SELLER_ID) == ["Покупатель открыл данные для входа по «ВКонтакте». "
                                    "Будьте на связи — может понадобиться код."]
    assert recipients(m2) == {SELLER_ID}

    m2.tg.calls.clear()
    req = await m2.ok("POST", f"/orders/{oid}/2fa")
    note = m2.tg.messages_to(SELLER_ID)
    assert len(note) == 1 and note[0]["text"].startswith("Покупатель просит код для «ВКонтакте»")
    assert button_path(note[0]) == "#/seller/2fa"
    await m2.ok("POST", f"/seller/2fa/{req['id']}", SELLER_ID, json_body={"code": "654321"})
    assert texts(m2, BUYER_ID) == ["Продавец прислал код. Он виден в заказе 5 минут."]
    assert recipients(m2) == {SELLER_ID, BUYER_ID}

    m2.tg.calls.clear()
    await m2.ok("POST", f"/orders/{oid}/confirm")
    assert texts(m2, SELLER_ID) == ["Заказ закрыт: «ВКонтакте», покупатель подтвердил установку. "
                                    "Аккаунт снова в каталоге. +135 ₽ к балансу."]
    assert recipients(m2) == {SELLER_ID}


async def test_admin_notify_all_and_off(make_env, tmp_path):
    env = await two_admins(make_env, "all")
    offer = await env.make_offer()
    env.tg.calls.clear()
    oid = (await env.create_order(offer["id"]))["order"]["id"]
    await env.ok("POST", f"/dev/orders/{oid}/mark-paid")
    await env.ok("POST", f"/orders/{oid}/reveal")
    await env.ok("POST", f"/orders/{oid}/confirm")
    oid2 = (await env.create_order(offer["id"]))["order"]["id"]
    await env.ok("POST", f"/orders/{oid2}/cancel")
    assert texts(env, ADMIN2) == texts(env, ADMIN_ID) == [
        "Новый заказ: «ВКонтакте», 150 ₽, продавец Продавец. Ждём оплату.",
        "Новая продажа: «ВКонтакте», 150 ₽, продавец Продавец.",
        "Покупатель открыл данные для входа: «ВКонтакте», продавец Продавец.",
        "Заказ завершён: «ВКонтакте», 150 ₽, продавец Продавец.",
        "Новый заказ: «ВКонтакте», 150 ₽, продавец Продавец. Ждём оплату.",
        "Заказ не оплачен: «ВКонтакте», продавец Продавец.",
    ]

    off = await make_env(admin_notify="off", db_path=str(tmp_path / "off.db"))
    await off.make_seller()
    off.tg.calls.clear()
    _, order = await off.paid_order()
    await off.ok("POST", f"/orders/{order['id']}/dispute", json_body={"reason": "Не получилось установить"})
    assert texts(off, ADMIN_ID) == []
    assert len(texts(off, SELLER_ID)) == 3  # новый заказ, оплачен, спор


async def test_dispute_refund_resolve(m2):
    _, order = await m2.paid_order()
    m2.tg.calls.clear()
    await m2.ok("POST", f"/orders/{order['id']}/dispute", json_body={"reason": "Код 123456 не подошёл, пароль тоже"})
    assert texts(m2, SELLER_ID)[0].startswith("Покупатель сообщил о проблеме с «ВКонтакте»")
    for admin in (ADMIN_ID, ADMIN2):
        msgs = m2.tg.messages_to(admin)
        assert [m["text"] for m in msgs] == ["Спор по заказу: «ВКонтакте», 150 ₽, продавец Продавец. Нужно решение."]
        assert button_path(msgs[0]) == "#/admin/orders"
    assert "123456" not in json.dumps(m2.tg.calls, ensure_ascii=False)  # причина спора в бот не идёт

    m2.tg.calls.clear()
    await m2.ok("POST", f"/admin/orders/{order['id']}/refund", ADMIN_ID, json_body={})
    assert texts(m2, BUYER_ID) == ["По вашему заказу «ВКонтакте» оформлен возврат. Деньги вернутся тем же "
                                   "способом, которым вы платили."]
    assert texts(m2, SELLER_ID) == ["Заказ закрыт: «ВКонтакте», покупателю оформлен возврат. "
                                    "Аккаунт снова в каталоге."]
    assert texts(m2, ADMIN_ID) == []
    assert texts(m2, ADMIN2) == ["Администратор @u1000 оформил возврат: «ВКонтакте», 150 ₽, продавец Продавец."]
    # Повтор возврата — 409 и без сообщений.
    m2.tg.calls.clear()
    assert (await m2.req("POST", f"/admin/orders/{order['id']}/refund", ADMIN_ID, json_body={})).status == 409
    assert m2.tg.calls == []

    _, order2 = await m2.paid_order(apple_id="other@icloud.com", password="Other-Pass-2")
    await m2.ok("POST", f"/orders/{order2['id']}/dispute", json_body={"reason": "Не получилось установить"})
    m2.tg.calls.clear()
    await m2.ok("POST", f"/admin/orders/{order2['id']}/resolve", ADMIN2, json_body={})
    assert texts(m2, BUYER_ID) == ["Спор по «ВКонтакте» закрыт: администратор проверил заказ, возврата не будет."]
    assert texts(m2, SELLER_ID) == ["Спор закрыт в вашу пользу: «ВКонтакте». Аккаунт снова в каталоге. "
                                    "+135 ₽ к балансу."]
    assert texts(m2, ADMIN2) == []
    assert texts(m2, ADMIN_ID) == ["Администратор @u1001 закрыл спор в пользу продавца: «ВКонтакте», 150 ₽, "
                                   "продавец Продавец."]


async def test_tasks_expire_and_autocomplete_exactly_once(m2):
    offer = await m2.make_offer()
    oid = (await m2.create_order(offer["id"]))["order"]["id"]
    m2.tg.calls.clear()
    m2.clock.advance(15 * 60 + 1)
    for _ in range(3):
        await tasks.run_once(m2.ctx)
        await m2.ctx.drain()
    assert texts(m2, SELLER_ID) == [f"Заказ на «ВКонтакте» не оплачен — аккаунт {MASKED} снова в каталоге."]
    assert recipients(m2) == {SELLER_ID}
    assert m2.db("SELECT status FROM orders WHERE id = ?", (oid,))[0][0] == "expired"

    _, order = await m2.paid_order()
    m2.tg.calls.clear()
    m2.clock.advance(24 * 3600 + 1)
    for _ in range(3):
        await tasks.run_once(m2.ctx)
        await m2.ctx.drain()
    assert texts(m2, SELLER_ID) == ["Заказ закрыт: «ВКонтакте», 24 часа прошли без жалоб. Аккаунт снова в каталоге. "
                                    "+135 ₽ к балансу."]


async def test_stale_order_expired_on_new_order(m2):
    offer = await m2.make_offer()
    await m2.create_order(offer["id"])
    m2.clock.advance(15 * 60 + 1)
    m2.tg.calls.clear()
    await m2.create_order(offer["id"], buyer=3001)  # просроченный заказ освобождается без фоновой задачи
    seller = texts(m2, SELLER_ID)
    assert seller[0].startswith("Заказ на «ВКонтакте» не оплачен") and seller[1].startswith("Новый заказ")
    await tasks.run_once(m2.ctx)
    await m2.ctx.drain()
    assert len(texts(m2, SELLER_ID)) == 2


async def test_duplicate_webhook_sends_once(m2):
    offer = await m2.make_offer()
    created = await m2.create_order(offer["id"])
    pid = m2.db("SELECT payment_id FROM orders WHERE id = ?", (created["order"]["id"],))[0][0]
    m2.yk.succeed(pid, amount={"value": "150.00", "currency": "RUB"})
    m2.tg.calls.clear()
    for _ in range(3):
        assert (await m2.yookassa_webhook(pid)).status == 200
    # И возврат покупателя в бота с проверкой статуса не дублирует продажу.
    await m2.webhook({"update_id": 9, "message": {"message_id": 1, "date": 0, "text": f"/start {created['order']['id']}",
                                                  "chat": {"id": BUYER_ID, "type": "private"},
                                                  "from": {"id": BUYER_ID, "first_name": "x"}}})
    assert [t for t in texts(m2, SELLER_ID) if t.startswith("Заказ оплачен")] == [texts(m2, SELLER_ID)[0]]
    assert len(texts(m2, SELLER_ID)) == 1
    assert len(texts(m2, ADMIN_ID)) == len(texts(m2, ADMIN2)) == 1


async def test_idempotent_replay_does_not_resend(m2):
    _, order = await m2.paid_order()
    m2.tg.calls.clear()
    key = {"X-Idempotency-Key": "confirm-key-0001"}
    await m2.ok("POST", f"/orders/{order['id']}/confirm", headers=key)
    resp = await m2.req("POST", f"/orders/{order['id']}/confirm", headers=key)
    assert resp.status == 200 and resp.headers.get("Idempotent-Replayed") == "true"
    assert len(texts(m2, SELLER_ID)) == 1


# ── выплаты ─────────────────────────────────────────────────────────────────

async def test_payout_events(m2):
    sid = (await m2.ok("GET", "/me", SELLER_ID))["seller_id"]
    grant(m2, sid, 5000)
    m2.tg.calls.clear()
    key = {"X-Idempotency-Key": "payout-notify-0001"}
    p1 = await m2.ok("POST", "/seller/payouts", SELLER_ID, json_body=card_body(1500), headers=key)
    replay = await m2.req("POST", "/seller/payouts", SELLER_ID, json_body=card_body(1500), headers=key)
    assert replay.headers.get("Idempotent-Replayed") == "true"
    seller = m2.tg.messages_to(SELLER_ID)
    assert [m["text"] for m in seller] == ["Заявка на вывод 1\xa0500 ₽ (карта) принята. Обычно обрабатываем "
                                           "в течение дня."]
    assert button_path(seller[0]) == "#/seller/payouts"
    for admin in (ADMIN_ID, ADMIN2):
        msgs = m2.tg.messages_to(admin)
        assert [m["text"] for m in msgs] == ["Новая заявка на вывод: 1\xa0500 ₽, карта."]
        assert button_path(msgs[0]) == "#/admin/payouts"

    p2 = await m2.ok("POST", "/seller/payouts", SELLER_ID, json_body=sbp_body(1000))
    m2.tg.calls.clear()
    await m2.ok("POST", f"/seller/payouts/{p2['id']}/cancel", SELLER_ID, json_body={})
    assert texts(m2, ADMIN_ID) == texts(m2, ADMIN2) == ["Продавец Продавец отменил заявку на вывод 1\xa0000 ₽."]
    assert texts(m2, SELLER_ID) == []

    m2.tg.calls.clear()
    await m2.ok("POST", f"/admin/payouts/{p1['id']}/take", ADMIN_ID)
    assert texts(m2, SELLER_ID) == ["Заявку на вывод 1\xa0500 ₽ взяли в работу."]
    assert texts(m2, ADMIN_ID) == []
    assert texts(m2, ADMIN2) == ["Администратор @u1000 взял заявку на вывод 1\xa0500 ₽ в работу, продавец Продавец."]

    m2.tg.calls.clear()
    await m2.ok("POST", f"/admin/payouts/{p1['id']}/paid", ADMIN_ID, json_body={"tx_ref": "OP-777"})
    assert texts(m2, SELLER_ID) == ["Выплата отправлена: 1\xa0500 ₽. Номер операции: OP-777."]
    assert texts(m2, ADMIN_ID) == []
    assert texts(m2, ADMIN2) == ["Администратор @u1000 отправил выплату 1\xa0500 ₽, карта, продавец Продавец."]

    p3 = await m2.ok("POST", "/seller/payouts", SELLER_ID, json_body=card_body(700))
    m2.tg.calls.clear()
    await m2.ok("POST", f"/admin/payouts/{p3['id']}/reject", ADMIN2, json_body={"note": "Карта не принимает"})
    assert texts(m2, SELLER_ID) == ["Заявка на вывод 700 ₽ отклонена: Карта не принимает. "
                                    "Сумма снова доступна для вывода."]
    assert texts(m2, ADMIN2) == []
    assert texts(m2, ADMIN_ID) == ["Администратор @u1001 отклонил заявку на вывод 700 ₽, продавец Продавец."]


# ── надёжность ──────────────────────────────────────────────────────────────

async def test_telegram_failure_does_not_break_api(m2, monkeypatch):
    _, order = await m2.paid_order()
    m2.tg.fail = {"sendMessage"}
    await m2.ok("POST", f"/orders/{order['id']}/confirm")

    async def boom(*args: Any, **kwargs: Any) -> bool:
        raise RuntimeError("network down")

    monkeypatch.setattr(m2.tg, "notify", boom)
    _, order2 = await m2.paid_order(apple_id="other@icloud.com", password="Other-Pass-2")
    await m2.ok("POST", f"/orders/{order2['id']}/dispute", json_body={"reason": "Не получилось установить"})
    sid = (await m2.ok("GET", "/me", SELLER_ID))["seller_id"]
    grant(m2, sid, 1000)
    await m2.ok("POST", "/seller/payouts", SELLER_ID, json_body=card_body(500))


async def test_no_secrets_in_any_message(m2):
    offer, order = await m2.paid_order()
    oid = order["id"]
    await m2.ok("POST", f"/orders/{oid}/reveal")
    req = await m2.ok("POST", f"/orders/{oid}/2fa")
    await m2.ok("POST", f"/seller/2fa/{req['id']}", SELLER_ID, json_body={"code": "654321"})
    await m2.ok("POST", f"/orders/{oid}/dispute", json_body={"reason": "Пароль не подошёл, звоните 89991112233"})
    await m2.ok("POST", f"/admin/orders/{oid}/refund", ADMIN_ID, json_body={"note": "Внутренняя заметка"})

    sid = (await m2.ok("GET", "/me", SELLER_ID))["seller_id"]
    grant(m2, sid, 5000)
    p_card = await m2.ok("POST", "/seller/payouts", SELLER_ID, json_body=card_body(1000))
    p_sbp = await m2.ok("POST", "/seller/payouts", SELLER_ID, json_body=sbp_body(1000))
    p_ton = await m2.ok("POST", "/seller/payouts", SELLER_ID,
                        json_body={"method": "crypto", "amount": 1000,
                                   "crypto": {"network": "TON", "address": TON_EQ, "memo": "memo-777"}})
    for p in (p_card, p_sbp, p_ton):
        await m2.ok("POST", f"/admin/payouts/{p['id']}/take", ADMIN_ID)
    await m2.ok("POST", f"/admin/payouts/{p_card['id']}/paid", ADMIN_ID, json_body={})
    await m2.ok("POST", f"/admin/payouts/{p_sbp['id']}/reject", ADMIN2, json_body={"note": "Не тот банк"})
    await m2.ok("POST", f"/admin/payouts/{p_ton['id']}/paid", ADMIN2, json_body={"tx_ref": "tx-1"})

    sent = m2.tg.by_method("sendMessage")
    assert len(sent) > 20
    blob = "\n".join(m["text"] + json.dumps(m.get("reply_markup", {}), ensure_ascii=False) for m in sent)
    for secret in (PASSWORD, APPLE_ID, "seller.mail", "654321", "4242", "9161234567", "1234567", "Иван Петров",
                   "Ivan Petrov", TON_EQ, TON_EQ[-4:], "memo-777", "89991112233", "Внутренняя заметка",
                   "u3000", str(BUYER_ID)):
        assert secret not in blob, secret


# ── очередь отправки ────────────────────────────────────────────────────────

class ScriptedTelegram(TelegramAPI):
    def __init__(self, errors: list[TelegramError | None]) -> None:
        super().__init__("1:token", "https://market.example")
        self.errors = errors
        self.sent: list[tuple[float, int, str]] = []

    async def call(self, method: str, payload: dict[str, Any]) -> Any:
        self.sent.append((time.monotonic(), payload["chat_id"], payload["text"]))
        error = self.errors.pop(0) if self.errors else None
        if error is not None:
            raise error
        return True


async def test_send_queue_per_chat_order_and_spacing():
    tg = ScriptedTelegram([])
    tg.per_chat_interval, tg.global_interval = 0.05, 0.0
    results = await asyncio.gather(*(tg.notify(1, f"m{i}") for i in range(3)), tg.notify(2, "other"))
    assert all(results)
    chat1 = [(t, text) for t, chat, text in tg.sent if chat == 1]
    assert [text for _, text in chat1] == ["m0", "m1", "m2"]
    assert all(b[0] - a[0] >= 0.045 for a, b in zip(chat1, chat1[1:]))
    other = next(t for t, chat, _ in tg.sent if chat == 2)
    assert other - tg.sent[0][0] < 0.04  # другой чат не ждёт очередь первого


async def test_send_queue_global_spacing():
    tg = ScriptedTelegram([])
    tg.per_chat_interval, tg.global_interval = 0.0, 0.02
    await asyncio.gather(*(tg.notify(chat, "x") for chat in range(5)))
    times = sorted(t for t, _, _ in tg.sent)
    assert times[-1] - times[0] >= 0.075


async def test_429_retried_once_403_ignored():
    tg = ScriptedTelegram([TelegramError("sendMessage", "Too Many Requests", 429, retry_after=0.01)])
    tg.per_chat_interval = tg.global_interval = 0.0
    assert await tg.notify(1, "hi") is True and len(tg.sent) == 2

    tg = ScriptedTelegram([TelegramError("sendMessage", "Too Many Requests", 429, retry_after=0.01)] * 2)
    tg.per_chat_interval = tg.global_interval = 0.0
    assert await tg.notify(1, "hi") is False and len(tg.sent) == 2

    tg = ScriptedTelegram([TelegramError("sendMessage", "Forbidden: bot was blocked by the user", 403)])
    tg.per_chat_interval = tg.global_interval = 0.0
    assert await tg.notify(1, "hi") is False and len(tg.sent) == 1


def test_admin_notify_config():
    base = {"MINIAPP_DEV": "1"}
    assert Config.from_env(base).admin_notify == "important"
    assert Config.from_env({**base, "MINIAPP_ADMIN_NOTIFY": "ALL"}).admin_notify == "all"
    assert Config.from_env({**base, "MINIAPP_ADMIN_NOTIFY": "off"}).admin_notify == "off"
    with pytest.raises(ConfigError):
        Config.from_env({**base, "MINIAPP_ADMIN_NOTIFY": "verbose"})
