"""Журнал действий (audit).

Правило: в details никогда не попадают пароли, Apple ID, коды 2FA, initData и
токены. Для изменений предложений пишем только имена изменённых полей.
"""

from __future__ import annotations

import re
import sqlite3
from datetime import datetime
from typing import Any

from .repo import actor_label
from .timeutil import iso

# Подстраховка: если в details случайно попадёт что-то похожее на секрет — вырезаем.
_SECRET_PATTERNS = [
    re.compile(r"\b\d{6}\b"),                                # коды 2FA
    re.compile(r"[\w.+-]+@[\w-]+(\.[\w-]+)+"),                # e-mail / Apple ID
    re.compile(r"(?i)(password|пароль|token|hash)\s*[=:]\s*\S+"),
]


def scrub(text: str) -> str:
    for pattern in _SECRET_PATTERNS:
        text = pattern.sub("[скрыто]", text)
    return text[:500]


def record(conn: sqlite3.Connection, now: datetime, actor: sqlite3.Row | None, action: str, target: str,
          details: str | None = None) -> None:
    """Запись в журнал. details — только несекретные сведения (никаких паролей/кодов)."""
    conn.execute(
        "INSERT INTO audit (at, actor_id, actor_label, action, target, details) VALUES (?, ?, ?, ?, ?, ?)",
        (iso(now), actor["id"] if actor is not None else 0, actor_label(actor), action, target,
         scrub(details) if details else None),
    )


def audit_json(row: sqlite3.Row) -> dict[str, Any]:
    out: dict[str, Any] = {
        "id": row["id"],
        "at": row["at"],
        "actor_id": row["actor_id"],
        "actor_label": row["actor_label"],
        "action": row["action"],
        "target": row["target"],
    }
    if row["details"]:
        out["details"] = row["details"]
    return out
