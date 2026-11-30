#!/usr/bin/env python3
"""Сгенерировать подписанный initData для ручной проверки API.

    python tools/make_initdata.py --id 111 --name Иван
    curl -H "Authorization: tma $(python tools/make_initdata.py --id 111)" http://127.0.0.1:8090/api/v1/me

По умолчанию подписывает токеном из BOT_TOKEN, а если его нет — токеном
режима разработки (MINIAPP_DEV=1 без BOT_TOKEN).
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from signum_market.auth import sign_init_data  # noqa: E402
from signum_market.config import DEV_BOT_TOKEN  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--id", type=int, default=111111, help="Telegram user id")
    parser.add_argument("--name", default="Тест", help="first_name")
    parser.add_argument("--username", default=None)
    parser.add_argument("--token", default=os.environ.get("BOT_TOKEN") or DEV_BOT_TOKEN)
    parser.add_argument("--age", type=int, default=0, help="сколько секунд назад была авторизация")
    args = parser.parse_args()

    user = {"id": args.id, "first_name": args.name, "language_code": "ru"}
    if args.username:
        user["username"] = args.username
    fields = {
        "query_id": "AAH-local-test",
        "user": json.dumps(user, ensure_ascii=False, separators=(",", ":")),
        "auth_date": str(int(time.time()) - args.age),
    }
    print(sign_init_data(fields, args.token))


if __name__ == "__main__":
    main()
