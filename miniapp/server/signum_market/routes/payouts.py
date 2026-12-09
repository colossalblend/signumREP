"""Вывод средств: заявки продавца и обработка администратором.

Реквизиты не попадают в логи, журнал, ответы для идемпотентности и сообщения бота. Полные реквизиты —
только админу через POST /admin/payouts/{id}/details (no-store, запись payout.view_details в журнал).
"""

from __future__ import annotations

import json
from decimal import Decimal, ROUND_DOWN
import logging
import sqlite3
from datetime import timedelta
from typing import Any

from aiohttp import web

from .. import audit, notifications, payouts, repo, sbp_banks
from ..context import Context, ctx, current_user, json_response, no_idempotency, path_id, rate_bucket, read_json, require_admin
from ..crypto import DecryptError
from ..errors import ApiError, conflict, not_found, rate_limited, validation
from ..payout_validation import (CRYPTO_NETWORKS, PayoutDataError, label_for, method_title, normalize_card,
                                 normalize_crypto, normalize_sbp)
from ..schemas import CreatePayoutBody, PayoutPaidBody, PayoutRejectBody, Strict
from ..timeutil import iso, parse
from .seller import require_seller

log = logging.getLogger(__name__)

routes = web.RouteTableDef()

MAX_AMOUNT = 10_000_000


class _Empty(Strict):
    """Пустое тело (лишние поля запрещены)."""


def _require_payout_seller(request: web.Request) -> sqlite3.Row:
    """Вывод средств — только одобренному, не приостановленному продавцу (бан отсекает middleware)."""
    return require_seller(request, write=True)


def _fresh_seller(conn: sqlite3.Connection, seller_id: str) -> sqlite3.Row:
    seller = repo.get_seller(conn, seller_id)
    if seller is None or seller["status"] != "approved":
        raise ApiError(403, "forbidden", "Кабинет продавца приостановлен администратором")
    return seller


# ── продавец ────────────────────────────────────────────────────────────────

def _saved_rows(conn: sqlite3.Connection, seller_id: str) -> list[sqlite3.Row]:
    return conn.execute(
        "SELECT * FROM payout_destinations WHERE seller_id = ? AND deleted = 0 "
        "ORDER BY last_used_at DESC, created_at DESC", (seller_id,)).fetchall()


@routes.get("/seller/payouts/options")
async def options(request: web.Request) -> web.Response:
    c = ctx(request)
    seller = _require_payout_seller(request)

    def load(conn: sqlite3.Connection) -> dict[str, Any]:
        return {
            "methods": payouts.methods(),
            "currency": c.cfg.currency,
            "available": payouts.balance(conn, seller["id"]).available,
            "min_amount": c.cfg.payout_min,
            "max_pending": c.cfg.payout_max_pending,
            "sbp_banks": sbp_banks.catalog(),
            "sbp_banks_updated_at": sbp_banks.UPDATED_AT,
            "crypto_networks": [{"id": key, "label": value["label"], "hint": value["hint"]}
                                for key, value in CRYPTO_NETWORKS.items()],
            "saved": [payouts.saved_json(r) for r in _saved_rows(conn, seller["id"])],
        }

    return json_response(await c.db.tx(load))


@routes.get("/seller/payouts")
async def list_payouts(request: web.Request) -> web.Response:
    c = ctx(request)
    seller = _require_payout_seller(request)

    def load(conn: sqlite3.Connection) -> list[dict[str, Any]]:
        rows = conn.execute("SELECT * FROM payouts WHERE seller_id = ? ORDER BY created_at DESC, rowid DESC "
                            "LIMIT 200", (seller["id"],)).fetchall()
        return [payouts.payout_json(r) for r in rows]

    return json_response({"items": await c.db.tx(load)})


def _new_destination(body: CreatePayoutBody) -> dict[str, Any] | None:
    """Нормализованные новые реквизиты или None, если выбраны сохранённые."""
    given = {name for name in ("card", "sbp", "crypto") if getattr(body, name) is not None}
    if body.saved_destination_id is not None:
        if given:
            raise validation("Выберите сохранённые реквизиты или введите новые")
        return None
    if given != {body.method}:
        raise validation({"card": "Введите номер карты", "sbp": "Введите телефон и выберите банк",
                          "crypto": "Введите адрес кошелька"}[body.method])
    try:
        if body.method == "card":
            assert body.card is not None
            return normalize_card(body.card.number, body.card.holder)
        if body.method == "sbp":
            assert body.sbp is not None
            return normalize_sbp(body.sbp.phone, body.sbp.bank_id, body.sbp.recipient)
        assert body.crypto is not None
        return normalize_crypto(body.crypto.network, body.crypto.address, body.crypto.memo)
    except PayoutDataError as exc:
        raise validation(exc.message) from None


def _create(conn: sqlite3.Connection, c: Context, user: sqlite3.Row, seller_id: str, body: CreatePayoutBody,
            dest: dict[str, Any] | None, rate: Decimal | None = None) -> sqlite3.Row:
    """Атомарно (BEGIN IMMEDIATE): проверка лимитов и доступного баланса, резерв суммы."""
    now_dt = c.clock.now()
    now = iso(now_dt)
    _fresh_seller(conn, seller_id)
    currency = c.cfg.currency

    since = iso(now_dt - timedelta(hours=1))
    recent = conn.execute("SELECT created_at FROM payouts WHERE seller_id = ? AND created_at > ? "
                          "ORDER BY created_at", (seller_id, since)).fetchall()
    if len(recent) >= c.cfg.payouts_per_hour:
        raise rate_limited((parse(recent[0]["created_at"]) + timedelta(hours=1) - now_dt).total_seconds())

    if body.amount < c.cfg.payout_min:
        raise validation(f"Минимальная сумма вывода — {payouts.money_text(c.cfg.payout_min, currency)}")
    if body.amount > MAX_AMOUNT:
        raise validation("Слишком большая сумма")
    open_count = conn.execute(
        "SELECT COUNT(*) FROM payouts WHERE seller_id = ? AND status IN ('pending', 'processing')",
        (seller_id,)).fetchone()[0]
    if open_count >= c.cfg.payout_max_pending:
        raise conflict("Слишком много заявок в обработке — дождитесь выплаты", "too_many_payouts")
    available = payouts.balance(conn, seller_id).available
    if body.amount > available:
        raise conflict(f"Недостаточно средств: доступно {payouts.money_text(available, currency)}",
                       "insufficient_balance")

    saved_id: str | None = None
    if dest is None:
        saved = conn.execute("SELECT * FROM payout_destinations WHERE id = ? AND seller_id = ? AND deleted = 0",
                             (body.saved_destination_id, seller_id)).fetchone()
        if saved is None:
            raise not_found("Сохранённые реквизиты не найдены")
        if saved["method"] != body.method:
            raise validation("Сохранённые реквизиты для другого способа вывода")
        try:
            dest = payouts.decrypt_destination(c.cipher, saved["id"], saved["details_enc"])
        except (DecryptError, ValueError):
            log.error("payout destination %s: decrypt failed", saved["id"])
            raise conflict("Эти реквизиты больше недоступны — введите их заново", "destination_unavailable") from None
        saved_id = saved["id"]
        conn.execute("UPDATE payout_destinations SET last_used_at = ? WHERE id = ?", (now, saved_id))
    elif body.save is not False:
        saved_id = _remember(conn, c, seller_id, dest, now)

    payout_id = repo.new_id("pay")
    conn.execute(
        "INSERT INTO payouts (id, seller_id, method, amount, currency, status, details_enc, destination_label, "
        "bank_id, bank_name, network, saved_destination_id, created_at, updated_at) "
        "VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?)",
        (payout_id, seller_id, dest["method"], body.amount, currency,
         payouts.encrypt_destination(c.cipher, payout_id, dest), label_for(dest), dest.get("bank_id"),
         dest.get("bank_name"), dest.get("network"), saved_id, now, now),
    )
    key = dest.get("network",dest["method"])
    if currency == "RUB" and key in payouts.TARIFFS:
        name, percent, fixed = payouts.TARIFFS[key]
        terms = dict(label=name, percent=percent, fixed_usdt=fixed,
                     percent_fee_kopecks=body.amount*percent, remaining_kopecks=body.amount*(100-percent))
        if fixed and rate is not None:
            net = (Decimal(terms["remaining_kopecks"]) / 100 / rate - fixed).quantize(
                Decimal("0.01"), rounding=ROUND_DOWN)
            if net <= 0:
                raise validation("Сумма вывода не покрывает комиссию")
            terms.update(rate=str(rate), net_usdt=str(net))
        conn.execute("UPDATE payouts SET fee_terms=? WHERE id=?", (json.dumps(terms),payout_id))
    audit.record(conn, now_dt, user, "payout.create", f"payout:{payout_id}",
                 f"{payouts.money_text(body.amount, currency)}, {method_title(dest)}")
    return conn.execute("SELECT * FROM payouts WHERE id = ?", (payout_id,)).fetchone()


def _remember(conn: sqlite3.Connection, c: Context, seller_id: str, dest: dict[str, Any], now: str) -> str | None:
    """Сохранить реквизиты продавца (без дублей). Возвращает id записи или None, если лимит исчерпан."""
    digest = payouts.destination_hash(c.cipher, dest)
    existing = conn.execute("SELECT id FROM payout_destinations WHERE seller_id = ? AND dest_hash = ? "
                            "AND deleted = 0", (seller_id, digest)).fetchone()
    if existing is not None:
        dest_id = existing["id"]
        # Те же реквизиты: обновляем имя владельца/получателя и метку.
        conn.execute("UPDATE payout_destinations SET details_enc = ?, label = ?, last_used_at = ? WHERE id = ?",
                     (payouts.encrypt_destination(c.cipher, dest_id, dest), label_for(dest), now, dest_id))
        return dest_id
    count = conn.execute("SELECT COUNT(*) FROM payout_destinations WHERE seller_id = ? AND deleted = 0",
                         (seller_id,)).fetchone()[0]
    if count >= c.cfg.max_payout_destinations:
        return None
    dest_id = repo.new_id("pdst")
    conn.execute(
        "INSERT INTO payout_destinations (id, seller_id, method, dest_hash, details_enc, label, created_at, "
        "last_used_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (dest_id, seller_id, dest["method"], digest, payouts.encrypt_destination(c.cipher, dest_id, dest),
         label_for(dest), now, now),
    )
    return dest_id


@routes.post("/seller/payouts")
async def create_payout(request: web.Request) -> web.Response:
    c = ctx(request)
    user = current_user(request)
    seller = _require_payout_seller(request)
    body = await read_json(request, CreatePayoutBody)
    dest = _new_destination(body)
    quote = None
    if body.method == "crypto" and c.cfg.currency == "RUB" and c.cfg.rolly_key:
        from ..rollypay import rate
        if dest is None or dest.get("network") in payouts.TARIFFS:
            quote = await rate(c.cfg)
    row = await c.db.tx(_create, c, user, seller["id"], body, dest, quote)
    notifications.payout_event(c, row["id"], "created")
    return json_response(payouts.payout_json(row))


@routes.post("/seller/payouts/{id}/cancel")
async def cancel_payout(request: web.Request) -> web.Response:
    c = ctx(request)
    user = current_user(request)
    seller = _require_payout_seller(request)
    payout_id = path_id(request)

    def run(conn: sqlite3.Connection) -> dict[str, Any]:
        now_dt = c.clock.now()
        row = conn.execute("SELECT * FROM payouts WHERE id = ? AND seller_id = ?",
                           (payout_id, seller["id"])).fetchone()
        if row is None:
            raise not_found("Заявка не найдена")
        if row["status"] != "pending":
            raise conflict("Отменить можно только заявку, которую ещё не взяли в работу", "invalid_transition")
        now = iso(now_dt)
        conn.execute("UPDATE payouts SET status = 'cancelled', processed_at = ?, updated_at = ? WHERE id = ?",
                     (now, now, payout_id))
        audit.record(conn, now_dt, user, "payout.cancel", f"payout:{payout_id}")
        return payouts.payout_json(conn.execute("SELECT * FROM payouts WHERE id = ?", (payout_id,)).fetchone())

    data = await c.db.tx(run)
    notifications.payout_event(c, payout_id, "cancelled")
    return json_response(data)


@routes.delete("/seller/payouts/saved/{id}")
async def delete_saved(request: web.Request) -> web.Response:
    c = ctx(request)
    user = current_user(request)
    seller = _require_payout_seller(request)
    dest_id = path_id(request)

    def run(conn: sqlite3.Connection) -> None:
        now_dt = c.clock.now()
        row = conn.execute("SELECT id FROM payout_destinations WHERE id = ? AND seller_id = ? AND deleted = 0",
                           (dest_id, seller["id"])).fetchone()
        if row is None:
            raise not_found("Реквизиты не найдены")
        # Мягкое удаление: шифротекст стирается, заявки хранят свою копию реквизитов.
        conn.execute("UPDATE payout_destinations SET deleted = 1, details_enc = X'', dest_hash = ? WHERE id = ?",
                     (f"deleted:{dest_id}", dest_id))
        audit.record(conn, now_dt, user, "payout_destination.delete", f"payout_destination:{dest_id}")

    await c.db.tx(run)
    return json_response({"ok": True})


# ── администратор ───────────────────────────────────────────────────────────

def _admin_one(conn: sqlite3.Connection, payout_id: str) -> dict[str, Any]:
    row = conn.execute("SELECT * FROM payouts WHERE id = ?", (payout_id,)).fetchone()
    return payouts.admin_payouts_json(conn, [row])[0]


def _get_payout(conn: sqlite3.Connection, payout_id: str) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM payouts WHERE id = ?", (payout_id,)).fetchone()
    if row is None:
        raise not_found("Заявка не найдена")
    return row


@routes.get("/admin/payouts")
async def admin_list(request: web.Request) -> web.Response:
    require_admin(request)
    c = ctx(request)
    status = request.query.get("status", "").strip()
    if status and status not in payouts.PAYOUT_STATUSES:
        raise validation("Неизвестный статус заявки")

    def load(conn: sqlite3.Connection) -> list[dict[str, Any]]:
        if status:
            rows = conn.execute("SELECT * FROM payouts WHERE status = ? ORDER BY created_at DESC, rowid DESC "
                                "LIMIT 500", (status,))
        else:
            rows = conn.execute("SELECT * FROM payouts ORDER BY created_at DESC, rowid DESC LIMIT 500")
        return payouts.admin_payouts_json(conn, rows.fetchall())

    return json_response({"items": await c.db.tx(load)})


@routes.post("/admin/payouts/{id}/details")
@rate_bucket("payout_details")
@no_idempotency
async def admin_details(request: web.Request) -> web.Response:
    admin = require_admin(request)
    c = ctx(request)
    payout_id = path_id(request)

    def run(conn: sqlite3.Connection) -> dict[str, Any]:
        row = _get_payout(conn, payout_id)
        try:
            dest = payouts.decrypt_destination(c.cipher, row["id"], row["details_enc"])
        except (DecryptError, ValueError):
            log.error("payout %s: decrypt failed", row["id"])
            raise ApiError(500, "internal", "Не получилось открыть реквизиты") from None
        audit.record(conn, c.clock.now(), admin, "payout.view_details", f"payout:{payout_id}")
        return payouts.details_json(row["id"], dest)

    response = json_response(await c.db.tx(run))
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"
    return response


async def apply_payout_take(c: Context, admin: sqlite3.Row, payout_id: str) -> dict[str, Any]:
    """Общая логика «взять в работу» — для HTTP-ручки и для кнопки админа в боте."""

    def run(conn: sqlite3.Connection) -> dict[str, Any]:
        now_dt = c.clock.now()
        row = _get_payout(conn, payout_id)
        if row["status"] != "pending":
            raise conflict("Взять в работу можно только новую заявку", "invalid_transition")
        conn.execute("UPDATE payouts SET status = 'processing', processed_by = ?, updated_at = ? WHERE id = ?",
                     (admin["id"], iso(now_dt), payout_id))
        audit.record(conn, now_dt, admin, "payout.take", f"payout:{payout_id}")
        return _admin_one(conn, payout_id)

    data = await c.db.tx(run)
    notifications.payout_event(c, payout_id, "processing", actor_id=admin["id"])
    return data


@routes.post("/admin/payouts/{id}/take")
async def admin_take(request: web.Request) -> web.Response:
    admin = require_admin(request)
    c = ctx(request)
    payout_id = path_id(request)
    await read_json(request, _Empty, allow_empty=True)
    data = await apply_payout_take(c, admin, payout_id)
    return json_response(data)


@routes.post("/admin/payouts/{id}/paid")
async def admin_paid(request: web.Request) -> web.Response:
    admin = require_admin(request)
    c = ctx(request)
    payout_id = path_id(request)
    body = await read_json(request, PayoutPaidBody)

    def run(conn: sqlite3.Connection) -> dict[str, Any]:
        now_dt = c.clock.now()
        now = iso(now_dt)
        row = _get_payout(conn, payout_id)
        if row["status"] not in payouts.OPEN_STATUSES:
            raise conflict("Выплатить можно только открытую заявку", "invalid_transition")
        conn.execute("UPDATE payouts SET status = 'paid', processed_at = ?, processed_by = ?, tx_ref = ?, "
                     "note = COALESCE(?, note), updated_at = ? WHERE id = ?",
                     (now, admin["id"], body.tx_ref, body.note, now, payout_id))
        audit.record(conn, now_dt, admin, "payout.paid", f"payout:{payout_id}", body.tx_ref or body.note)
        return _admin_one(conn, payout_id)

    item = await c.db.tx(run)
    notifications.payout_event(c, payout_id, "paid", actor_id=admin["id"])
    return json_response(item)


@routes.post("/admin/payouts/{id}/reject")
async def admin_reject(request: web.Request) -> web.Response:
    admin = require_admin(request)
    c = ctx(request)
    payout_id = path_id(request)
    body = await read_json(request, PayoutRejectBody)

    def run(conn: sqlite3.Connection) -> tuple[dict[str, Any], int]:
        now_dt = c.clock.now()
        now = iso(now_dt)
        row = _get_payout(conn, payout_id)
        if row["status"] not in payouts.OPEN_STATUSES:
            raise conflict("Эта заявка уже закрыта", "invalid_transition")
        # Резерв снимается сам: rejected не входит ни в зарезервированное, ни в выплаченное.
        conn.execute("UPDATE payouts SET status = 'rejected', processed_at = ?, processed_by = ?, note = ?, "
                     "updated_at = ? WHERE id = ?", (now, admin["id"], body.note, now, payout_id))
        audit.record(conn, now_dt, admin, "payout.reject", f"payout:{payout_id}", f"причина: {body.note}")
        seller = repo.get_seller(conn, row["seller_id"])
        return _admin_one(conn, payout_id), seller["user_id"]

    item, _seller_user = await c.db.tx(run)
    notifications.payout_event(c, payout_id, "rejected", actor_id=admin["id"])
    return json_response(item)

