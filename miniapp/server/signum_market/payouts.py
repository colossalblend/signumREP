"""Вывод средств продавцов: баланс, шифрование реквизитов, формы ответа.

available = (завершённые продажи − комиссия) − выплачено − зарезервировано заявками pending/processing.
Реквизиты хранятся только как AES-GCM(JSON) с aad = id заявки / id сохранённых реквизитов.
Наружу (продавцу и в списках админа) — только маска destination_label.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import sqlite3
from dataclasses import dataclass
from typing import Any, Iterable

from . import repo
from .crypto import Cipher
from .payout_validation import identity

PAYOUT_STATUSES = ("pending", "processing", "paid", "rejected", "cancelled")
OPEN_STATUSES = ("pending", "processing")


@dataclass(frozen=True)
class Balance:
    earned: int = 0          # завершённые продажи за вычетом комиссии
    pending: int = 0         # оплачено, но не завершено
    reserved: int = 0        # в заявках pending/processing
    withdrawn: int = 0       # выплачено

    @property
    def available(self) -> int:
        return max(0, self.earned - self.withdrawn - self.reserved)


def balances(conn: sqlite3.Connection, seller_ids: Iterable[str]) -> dict[str, Balance]:
    ids = list(dict.fromkeys(seller_ids))
    if not ids:
        return {}
    ph = repo.placeholders(ids)
    acc: dict[str, dict[str, int]] = {sid: {"earned": 0, "pending": 0, "reserved": 0, "withdrawn": 0} for sid in ids}
    for row in conn.execute(
        f"SELECT seller_id, status, price, commission_percent FROM orders WHERE seller_id IN ({ph}) "
        f"AND status IN ('completed', 'paid', 'delivered', 'disputed')", ids
    ):
        net = repo.net_amount(row["price"], row["commission_percent"])
        acc[row["seller_id"]]["earned" if row["status"] == "completed" else "pending"] += net
    for row in conn.execute(
        f"SELECT seller_id, status, COALESCE(SUM(amount), 0) AS total FROM payouts WHERE seller_id IN ({ph}) "
        f"AND status IN ('pending', 'processing', 'paid') GROUP BY seller_id, status", ids
    ):
        acc[row["seller_id"]]["withdrawn" if row["status"] == "paid" else "reserved"] += row["total"]
    return {sid: Balance(**values) for sid, values in acc.items()}


def balance(conn: sqlite3.Connection, seller_id: str) -> Balance:
    return balances(conn, [seller_id])[seller_id]


# ── реквизиты ───────────────────────────────────────────────────────────────

def _dedupe_key(cipher: Cipher) -> bytes:
    return hmac.new(cipher.label_key, b"signum-market/payout-destination", hashlib.sha256).digest()


def destination_hash(cipher: Cipher, dest: dict[str, Any]) -> str:
    """Ключевой HMAC реквизитов: одинаковые реквизиты продавца сохраняются один раз.
    Голый хеш номера карты не хранится — без ключа данных его не перебрать."""
    return hmac.new(_dedupe_key(cipher), identity(dest).encode(), hashlib.sha256).hexdigest()


def encrypt_destination(cipher: Cipher, record_id: str, dest: dict[str, Any]) -> bytes:
    return cipher.encrypt(json.dumps(dest, ensure_ascii=False, sort_keys=True), associated_data=record_id)


def decrypt_destination(cipher: Cipher, record_id: str, blob: bytes) -> dict[str, Any]:
    return json.loads(cipher.decrypt(blob, associated_data=record_id))


# ── формы ответа (types.ts) ─────────────────────────────────────────────────

# Commission is included in the reserved gross amount. Fixed components stay in USDT.
TARIFFS = {
    "USDT_TRC20": ("USDT TRC-20", 0, 3),
    "USDT_BEP20": ("USDT BEP-20", 1, 2),
    "USDT_ERC20": ("USDT ERC-20", 1, 1),
    "USDT_TON": ("USDT TON", 1, 1),
    "card": ("Карта РФ", 4, 0),
    "TON": ("TON", 1, 1),
    "ETH": ("ETH", 2, 1),
}


def methods():
    return [dict(id=key, label=name, percent=pct, fixed_usdt=fixed)
            for key, (name,pct,fixed) in TARIFFS.items()]


def payout_json(row: sqlite3.Row) -> dict[str, Any]:
    out: dict[str, Any] = {
        "id": row["id"],
        "method": row["method"],
        "amount": row["amount"],
        "currency": row["currency"],
        "status": row["status"],
        "destination_label": row["destination_label"],
    }
    if "fee_terms" in row.keys() and row["fee_terms"]:
        out["fee_terms"] = json.loads(row["fee_terms"])
    if row["bank_name"]:
        out["bank_name"] = row["bank_name"]
    if row["network"]:
        out["network"] = row["network"]
    out["created_at"] = row["created_at"]
    for name in ("processed_at", "note", "tx_ref"):
        if row[name]:
            out[name] = row[name]
    return out


def admin_payouts_json(conn: sqlite3.Connection, rows: list[sqlite3.Row]) -> list[dict[str, Any]]:
    if not rows:
        return []
    seller_ids = list({r["seller_id"] for r in rows})
    sellers = {r["id"]: r for r in conn.execute(
        f"SELECT * FROM sellers WHERE id IN ({repo.placeholders(seller_ids)})", seller_ids)}
    users = {sid: repo.get_user(conn, s["user_id"]) for sid, s in sellers.items()}
    money = balances(conn, seller_ids)
    out = []
    for row in rows:
        seller = sellers[row["seller_id"]]
        item = payout_json(row)
        item["seller"] = {"id": seller["id"], "display_name": seller["display_name"]}
        item["user"] = repo.user_json(users[seller["id"]])
        item["seller_available"] = money[seller["id"]].available
        out.append(item)
    return out


def saved_json(row: sqlite3.Row) -> dict[str, Any]:
    return {"id": row["id"], "method": row["method"], "label": row["label"], "last_used_at": row["last_used_at"]}


def details_json(payout_id: str, dest: dict[str, Any]) -> dict[str, Any]:
    """PayoutDetails — полные реквизиты (только админу, по отдельному запросу)."""
    method = dest["method"]
    out: dict[str, Any] = {"payout_id": payout_id, "method": method}
    if method == "card":
        out["card_number"] = dest["number"]
        if dest.get("holder"):
            out["card_holder"] = dest["holder"]
    elif method == "sbp":
        out.update(sbp_phone=dest["phone"], sbp_bank_id=dest["bank_id"], sbp_bank_name=dest["bank_name"],
                   sbp_recipient=dest["recipient"])
    else:
        out.update(crypto_network=dest["network"], crypto_address=dest["address"])
        if dest.get("memo"):
            out["crypto_memo"] = dest["memo"]
    return out


def money_text(amount: int, currency: str) -> str:
    digits = f"{amount:,}".replace(",", " ")
    return f"{digits} ₽" if currency == "RUB" else f"{digits} ⭐"

