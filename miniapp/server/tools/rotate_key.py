#!/usr/bin/env python3
"""Смена ключа шифрования MINIAPP_DATA_KEY (перешифровка базы).

Сервис должен быть ОСТАНОВЛЕН. Сначала сделайте резервную копию базы.

    MINIAPP_DATA_KEY_OLD=<старый> MINIAPP_DATA_KEY=<новый> MINIAPP_DB_PATH=/var/lib/signum-market/market.db \
        python tools/rotate_key.py

Что делается (одной транзакцией — при любой ошибке база не меняется):
  * данные Apple ID (credentials_enc, aad = id аккаунта) и пароль связки ключей ipatool
    (session_key_enc, aad = id + ":session") перешифровываются новым ключом;
  * apple_id_hash пересчитывается (HMAC на подключе нового ключа);
  * реквизиты выплат (payouts.details_enc, aad = id заявки; payout_destinations.details_enc,
    aad = id реквизитов) перешифровываются, dest_hash пересчитывается;
  * коды 2FA не переносятся — стираются (живут минуты);
  * сессии ipatool на диске не трогаются (их пароль связки ключей не меняется).
Псевдонимы покупателей («Покупатель #ab12») после смены ключа станут другими — это ожидаемо.
"""

from __future__ import annotations

import os
import sqlite3
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from signum_market import payouts, repo  # noqa: E402
from signum_market.config import ConfigError, parse_data_key  # noqa: E402
from signum_market.crypto import Cipher  # noqa: E402


def apple_id_hash(cipher: Cipher, apple_id: str) -> str:
    import hashlib
    import hmac

    return hmac.new(cipher.label_key, apple_id.strip().lower().encode(), hashlib.sha256).hexdigest()


def rotate(conn: sqlite3.Connection, old: Cipher, new: Cipher) -> dict[str, int]:
    """Перешифровать всё внутри уже открытой транзакции. Исключение — если старый ключ не подходит."""
    stats = {"accounts": 0, "twofa_wiped": 0, "payouts": 0}
    rows = conn.execute("SELECT id, credentials_enc, session_key_enc FROM apple_accounts "
                        "WHERE credentials_enc IS NOT NULL").fetchall()
    for row in rows:
        account_id = row[0]
        apple_id, password = repo.decrypt_credentials(old, account_id, row[1])
        session = old.decrypt(row[2], associated_data=account_id + ":session") if row[2] is not None else None
        conn.execute(
            "UPDATE apple_accounts SET credentials_enc = ?, session_key_enc = ?, apple_id_hash = ? WHERE id = ?",
            (repo.encrypt_credentials(new, account_id, apple_id, password),
             new.encrypt(session, associated_data=account_id + ":session") if session is not None else None,
             apple_id_hash(new, apple_id), account_id))
        stats["accounts"] += 1
    for pid, blob in conn.execute("SELECT id, details_enc FROM payouts").fetchall():
        dest = payouts.decrypt_destination(old, pid, blob)
        conn.execute("UPDATE payouts SET details_enc = ? WHERE id = ?",
                     (payouts.encrypt_destination(new, pid, dest), pid))
        stats["payouts"] += 1
    for did, blob in conn.execute("SELECT id, details_enc FROM payout_destinations WHERE deleted = 0").fetchall():
        dest = payouts.decrypt_destination(old, did, blob)
        conn.execute("UPDATE payout_destinations SET details_enc = ?, dest_hash = ? WHERE id = ?",
                     (payouts.encrypt_destination(new, did, dest), payouts.destination_hash(new, dest), did))
        stats["payouts"] += 1
    stats["twofa_wiped"] = conn.execute(
        "UPDATE twofa_requests SET status = 'expired', code_enc = NULL WHERE code_enc IS NOT NULL").rowcount
    return stats


def main() -> int:
    try:
        old = Cipher(parse_data_key(os.environ["MINIAPP_DATA_KEY_OLD"]))
        new = Cipher(parse_data_key(os.environ["MINIAPP_DATA_KEY"]))
    except KeyError as exc:
        print(f"Не задана переменная {exc}", file=sys.stderr)
        return 2
    except ConfigError as exc:
        print(exc, file=sys.stderr)
        return 2
    db_path = os.environ.get("MINIAPP_DB_PATH", "")
    if not db_path or not Path(db_path).is_file():
        print("MINIAPP_DB_PATH: файл базы не найден", file=sys.stderr)
        return 2
    conn = sqlite3.connect(db_path, isolation_level=None)
    conn.execute("BEGIN EXCLUSIVE")
    try:
        stats = rotate(conn, old, new)
    except Exception as exc:  # noqa: BLE001
        conn.execute("ROLLBACK")
        print(f"Не получилось (база не изменена): {type(exc).__name__}", file=sys.stderr)
        return 1
    conn.execute("COMMIT")
    conn.close()
    print(f"Готово: аккаунтов перешифровано {stats['accounts']}, кодов 2FA стёрто {stats['twofa_wiped']}, "
          f"реквизитов выплат перешифровано {stats['payouts']}. "
          "Запустите сервис с новым MINIAPP_DATA_KEY и уничтожьте старый ключ.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
