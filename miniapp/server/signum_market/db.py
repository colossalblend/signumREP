"""SQLite: одно соединение, один поток.

Все обращения к БД идут через однопоточный executor, поэтому операции строго
последовательны, а каждая функция выполняется внутри своей транзакции
(BEGIN IMMEDIATE … COMMIT / ROLLBACK при исключении). Это делает атомарными,
например, проверку свободных слотов и создание заказа.
"""

from __future__ import annotations

import asyncio
import contextlib
import os
import functools
import logging
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Callable, TypeVar

log = logging.getLogger(__name__)

T = TypeVar("T")

MIGRATIONS: list[str] = [
    # 1 — исходная схема (ревизия 2 контракта: аккаунты Apple ID, ЮKassa, устройство покупателя)
    """
    CREATE TABLE users (
        id            INTEGER PRIMARY KEY,           -- Telegram user id
        first_name    TEXT NOT NULL,
        last_name     TEXT,
        username      TEXT,
        photo_url     TEXT,
        language_code TEXT,
        device_model  TEXT,
        device_ios    TEXT,
        banned        INTEGER NOT NULL DEFAULT 0,
        ban_note      TEXT,
        created_at    TEXT NOT NULL,
        last_seen_at  TEXT NOT NULL
    );
    CREATE INDEX users_username ON users(username);

    CREATE TABLE sellers (
        id            TEXT PRIMARY KEY,
        user_id       INTEGER NOT NULL UNIQUE REFERENCES users(id),
        status        TEXT NOT NULL CHECK (status IN ('pending','approved','rejected','suspended')),
        display_name  TEXT NOT NULL,
        about         TEXT NOT NULL DEFAULT '',
        contact       TEXT NOT NULL DEFAULT '',
        note          TEXT,
        submitted_at  TEXT NOT NULL,
        approved_at   TEXT,
        updated_at    TEXT NOT NULL
    );
    CREATE INDEX sellers_status ON sellers(status);

    CREATE TABLE apps (
        id            TEXT PRIMARY KEY,
        title         TEXT NOT NULL,
        bundle_id     TEXT NOT NULL UNIQUE,
        app_store_id  TEXT NOT NULL UNIQUE,
        developer     TEXT NOT NULL,
        category      TEXT NOT NULL,
        color         TEXT NOT NULL,
        icon_url      TEXT,
        description   TEXT NOT NULL DEFAULT '',
        min_ios       TEXT NOT NULL DEFAULT '15.0',
        hidden        INTEGER NOT NULL DEFAULT 0,
        created_at    TEXT NOT NULL,
        updated_at    TEXT NOT NULL
    );

    -- Аккаунт Apple ID продавца. Логин и пароль — AES-GCM({"apple_id","password"}), aad = id.
    CREATE TABLE apple_accounts (
        id                TEXT PRIMARY KEY,
        seller_id         TEXT NOT NULL REFERENCES sellers(id),
        apple_id_hash     TEXT NOT NULL,              -- HMAC от e-mail: защита от повторного добавления
        apple_id_masked   TEXT NOT NULL,
        credentials_enc   BLOB,
        session_key_enc   BLOB,                       -- пароль связки ключей ipatool, aad = id + ':session'
        name              TEXT,
        storefront        TEXT NOT NULL DEFAULT 'US',
        login_state       TEXT NOT NULL CHECK (login_state IN ('ok','needs_code','failed')),
        error             TEXT,
        enabled           INTEGER NOT NULL DEFAULT 1,
        deleted           INTEGER NOT NULL DEFAULT 0,
        last_sync_at      TEXT,
        created_at        TEXT NOT NULL,
        updated_at        TEXT NOT NULL
    );
    CREATE INDEX apple_accounts_seller ON apple_accounts(seller_id);
    CREATE UNIQUE INDEX apple_accounts_unique ON apple_accounts(apple_id_hash) WHERE deleted = 0;

    -- Приложение из покупок аккаунта. id — это id предложения (Offer.id).
    CREATE TABLE account_apps (
        id            TEXT PRIMARY KEY,
        account_id    TEXT NOT NULL REFERENCES apple_accounts(id),
        app_store_id  TEXT NOT NULL,
        bundle_id     TEXT NOT NULL,
        title         TEXT NOT NULL,
        developer     TEXT NOT NULL DEFAULT '',
        icon_url      TEXT,
        version       TEXT,
        app_id        TEXT REFERENCES apps(id),
        present       INTEGER NOT NULL DEFAULT 1,      -- есть в последней синхронизации
        selling       INTEGER NOT NULL DEFAULT 0,
        price         INTEGER CHECK (price IS NULL OR price BETWEEN 1 AND 1000000),
        updated_at    TEXT NOT NULL,
        UNIQUE (account_id, app_store_id)
    );
    CREATE INDEX account_apps_app ON account_apps(app_id);

    CREATE TABLE login_attempts (
        seller_id     TEXT NOT NULL,
        at            TEXT NOT NULL
    );
    CREATE INDEX login_attempts_seller ON login_attempts(seller_id, at);

    CREATE TABLE orders (
        id                          TEXT PRIMARY KEY,
        buyer_id                    INTEGER NOT NULL REFERENCES users(id),
        offer_id                    TEXT NOT NULL REFERENCES account_apps(id),
        account_id                  TEXT NOT NULL REFERENCES apple_accounts(id),
        seller_id                   TEXT NOT NULL REFERENCES sellers(id),
        app_id                      TEXT NOT NULL REFERENCES apps(id),
        price                       INTEGER NOT NULL,
        currency                    TEXT NOT NULL,
        commission_percent          INTEGER NOT NULL,
        storefront                  TEXT NOT NULL,
        device_model                TEXT NOT NULL,
        device_ios                  TEXT NOT NULL,
        status                      TEXT NOT NULL CHECK (status IN
            ('pending_payment','paid','delivered','completed','disputed','refunded','expired')),
        payment_provider            TEXT NOT NULL CHECK (payment_provider IN ('yookassa','stars')),
        payment_id                  TEXT UNIQUE,     -- id платежа ЮKassa
        payment_url                 TEXT,
        created_at                  TEXT NOT NULL,
        pay_until                   TEXT NOT NULL,
        paid_at                     TEXT,
        access_until                TEXT,
        revealed                    INTEGER NOT NULL DEFAULT 0,
        revealed_at                 TEXT,
        completed_at                TEXT,
        refunded_at                 TEXT,
        dispute_reason              TEXT,
        admin_note                  TEXT,
        telegram_payment_charge_id  TEXT UNIQUE,
        provider_payment_charge_id  TEXT,
        updated_at                  TEXT NOT NULL
    );
    CREATE INDEX orders_buyer ON orders(buyer_id, created_at);
    CREATE INDEX orders_seller ON orders(seller_id, created_at);
    CREATE INDEX orders_status ON orders(status);
    -- Занятость аккаунта: не больше одного активного заказа на аккаунт — гарантия на уровне БД.
    CREATE UNIQUE INDEX orders_account_lock ON orders(account_id)
        WHERE status IN ('pending_payment', 'paid', 'delivered', 'disputed');

    -- Платежи, которые не удалось привязать к заказу (возвращаются автоматически).
    CREATE TABLE orphan_payments (
        provider      TEXT NOT NULL,
        payment_ref   TEXT NOT NULL,
        user_id       INTEGER,
        order_id      TEXT,
        amount        INTEGER,
        currency      TEXT,
        reason        TEXT NOT NULL,
        refunded      INTEGER NOT NULL DEFAULT 0,
        created_at    TEXT NOT NULL,
        PRIMARY KEY (provider, payment_ref)
    );

    CREATE TABLE twofa_requests (
        id            TEXT PRIMARY KEY,
        order_id      TEXT NOT NULL REFERENCES orders(id),
        seller_id     TEXT NOT NULL REFERENCES sellers(id),
        status        TEXT NOT NULL CHECK (status IN ('waiting','answered','expired')),
        created_at    TEXT NOT NULL,
        answered_at   TEXT,
        expires_at    TEXT NOT NULL,
        code_enc      BLOB
    );
    CREATE INDEX twofa_order ON twofa_requests(order_id, created_at);
    CREATE INDEX twofa_seller_status ON twofa_requests(seller_id, status);

    CREATE TABLE idempotency (
        user_id       INTEGER NOT NULL,
        route         TEXT NOT NULL,
        key           TEXT NOT NULL,
        body_hash     TEXT NOT NULL,
        status        INTEGER NOT NULL,
        response      TEXT NOT NULL,
        created_at    TEXT NOT NULL,
        PRIMARY KEY (user_id, route, key)
    );
    CREATE INDEX idempotency_created ON idempotency(created_at);

    CREATE TABLE audit (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        at            TEXT NOT NULL,
        actor_id      INTEGER NOT NULL,
        actor_label   TEXT NOT NULL,
        action        TEXT NOT NULL,
        target        TEXT NOT NULL,
        details       TEXT
    );
    """,
    # 2 — вывод средств продавцов: заявки и сохранённые реквизиты
    """
    -- Реквизиты сохраняются только зашифрованными: AES-GCM(JSON), aad = id записи.
    CREATE TABLE payout_destinations (
        id            TEXT PRIMARY KEY,
        seller_id     TEXT NOT NULL REFERENCES sellers(id),
        method        TEXT NOT NULL CHECK (method IN ('card','sbp','crypto')),
        dest_hash     TEXT NOT NULL,              -- HMAC нормализованных реквизитов (подключ ключа данных)
        details_enc   BLOB NOT NULL,
        label         TEXT NOT NULL,
        created_at    TEXT NOT NULL,
        last_used_at  TEXT NOT NULL,
        deleted       INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX payout_destinations_seller ON payout_destinations(seller_id, deleted, last_used_at);
    CREATE UNIQUE INDEX payout_destinations_unique ON payout_destinations(seller_id, dest_hash) WHERE deleted = 0;

    CREATE TABLE payouts (
        id                    TEXT PRIMARY KEY,
        seller_id             TEXT NOT NULL REFERENCES sellers(id),
        method                TEXT NOT NULL CHECK (method IN ('card','sbp','crypto')),
        amount                INTEGER NOT NULL CHECK (amount > 0),
        currency              TEXT NOT NULL,
        status                TEXT NOT NULL CHECK (status IN ('pending','processing','paid','rejected','cancelled')),
        details_enc           BLOB NOT NULL,
        destination_label     TEXT NOT NULL,
        bank_id               TEXT,
        bank_name             TEXT,
        network               TEXT,
        saved_destination_id  TEXT REFERENCES payout_destinations(id),
        created_at            TEXT NOT NULL,
        updated_at            TEXT NOT NULL,
        processed_at          TEXT,
        processed_by          INTEGER,
        note                  TEXT,
        tx_ref                TEXT
    );
    CREATE INDEX payouts_seller ON payouts(seller_id, created_at);
    CREATE INDEX payouts_status ON payouts(status, created_at);
    """,
    """
    CREATE TABLE orders_new (
        id                          TEXT PRIMARY KEY,
        buyer_id                    INTEGER NOT NULL REFERENCES users(id),
        offer_id                    TEXT NOT NULL REFERENCES account_apps(id),
        account_id                  TEXT NOT NULL REFERENCES apple_accounts(id),
        seller_id                   TEXT NOT NULL REFERENCES sellers(id),
        app_id                      TEXT NOT NULL REFERENCES apps(id),
        price                       INTEGER NOT NULL,
        currency                    TEXT NOT NULL,
        commission_percent          INTEGER NOT NULL,
        storefront                  TEXT NOT NULL,
        device_model                TEXT NOT NULL,
        device_ios                  TEXT NOT NULL,
        status                      TEXT NOT NULL CHECK (status IN
            ('pending_payment','paid','delivered','completed','disputed','refunded','expired')),
        payment_provider            TEXT NOT NULL CHECK (payment_provider IN ('yookassa','stars','rollypay')),
        payment_id                  TEXT UNIQUE,     -- id платежа ЮKassa
        payment_url                 TEXT,
        created_at                  TEXT NOT NULL,
        pay_until                   TEXT NOT NULL,
        paid_at                     TEXT,
        access_until                TEXT,
        revealed                    INTEGER NOT NULL DEFAULT 0,
        revealed_at                 TEXT,
        completed_at                TEXT,
        refunded_at                 TEXT,
        dispute_reason              TEXT,
        admin_note                  TEXT,
        telegram_payment_charge_id  TEXT UNIQUE,
        provider_payment_charge_id  TEXT,
        updated_at                  TEXT NOT NULL
    );
    INSERT INTO orders_new SELECT * FROM orders;
    DROP TABLE orders;
    ALTER TABLE orders_new RENAME TO orders;
    CREATE INDEX orders_buyer ON orders(buyer_id, created_at);
    CREATE INDEX orders_seller ON orders(seller_id, created_at);
    CREATE INDEX orders_status ON orders(status);
    -- Занятость аккаунта: не больше одного активного заказа на аккаунт — гарантия на уровне БД.
    CREATE UNIQUE INDEX orders_account_lock ON orders(account_id)
        WHERE status IN ('pending_payment', 'paid', 'delivered', 'disputed');

    ALTER TABLE payouts ADD COLUMN fee_terms TEXT;
    """,
]


class Database:
    def __init__(self, path: str):
        self.path = path
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="sqlite")
        self._conn: sqlite3.Connection | None = None

    async def open(self) -> None:
        await self._submit(self._open)

    async def close(self) -> None:
        if self._conn is not None:
            await self._submit(self._close)
        self._executor.shutdown(wait=True)

    async def tx(self, fn: Callable[..., T], *args: Any, **kwargs: Any) -> T:
        """Выполнить fn(conn, *args, **kwargs) в транзакции в потоке БД."""
        return await self._submit(self._run_tx, fn, args, kwargs)

    # ── внутреннее ──────────────────────────────────────────────────────────

    async def _submit(self, fn: Callable[..., T], *args: Any) -> T:
        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(self._executor, functools.partial(fn, *args))

    def _open(self) -> None:
        if self.path != ":memory:":
            Path(self.path).parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            # Файл БД содержит шифротексты паролей и журнал — только для владельца.
            fd = os.open(self.path, os.O_RDWR | os.O_CREAT, 0o600)
            os.close(fd)
            with contextlib.suppress(OSError):
                os.chmod(self.path, 0o600)
        conn = sqlite3.connect(self.path, isolation_level=None, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA foreign_keys=ON")
        conn.execute("PRAGMA synchronous=NORMAL")
        conn.execute("PRAGMA busy_timeout=5000")
        conn.create_function("casefold", 1, _casefold, deterministic=True)
        self._conn = conn
        self._migrate(conn)

    def _close(self) -> None:
        assert self._conn is not None
        self._conn.close()
        self._conn = None

    def _run_tx(self, fn: Callable[..., T], args: tuple, kwargs: dict) -> T:
        conn = self._conn
        if conn is None:
            raise RuntimeError("database is closed")
        conn.execute("BEGIN IMMEDIATE")
        try:
            result = fn(conn, *args, **kwargs)
        except BaseException:
            conn.execute("ROLLBACK")
            raise
        conn.execute("COMMIT")
        return result

    @staticmethod
    def _migrate(conn: sqlite3.Connection) -> None:
        version = conn.execute("PRAGMA user_version").fetchone()[0]
        for index, script in enumerate(MIGRATIONS[version:], start=version + 1):
            log.info("applying migration %d", index)
            if index == 3:
                conn.execute("PRAGMA foreign_keys=OFF")
            conn.execute("BEGIN IMMEDIATE")
            try:
                for statement in _split_sql(script):
                    conn.execute(statement)
                if index == 3 and conn.execute("PRAGMA foreign_key_check").fetchone():
                    raise sqlite3.IntegrityError("order migration broke foreign keys")
                conn.execute(f"PRAGMA user_version={int(index)}")
                conn.execute("COMMIT")
            except BaseException:
                conn.execute("ROLLBACK")
                raise
            finally:
                if index == 3:
                    conn.execute("PRAGMA foreign_keys=ON")


def _casefold(value: object) -> object:
    return value.casefold() if isinstance(value, str) else value


def _split_sql(script: str) -> list[str]:
    statements, buf = [], []
    for line in script.splitlines():
        stripped = line.split("--", 1)[0].rstrip()
        if not stripped.strip():
            continue
        buf.append(stripped)
        if stripped.endswith(";") and sqlite3.complete_statement("\n".join(buf)):
            statements.append("\n".join(buf))
            buf = []
    if buf and "".join(buf).strip():
        statements.append("\n".join(buf))
    return statements

