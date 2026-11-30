"""Запуск: python -m signum_market"""

from __future__ import annotations

import base64
import logging
import os
import sys

from aiohttp import web

from . import redact
from .app import create_app
from .config import Config, ConfigError


def main() -> None:
    # База, журнал WAL и каталоги сессий ipatool создаются только для владельца процесса.
    os.umask(0o077)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    try:
        cfg = Config.from_env()
    except ConfigError as exc:
        print(f"Ошибка конфигурации: {exc}", file=sys.stderr)
        sys.exit(2)
    redact.install([cfg.bot_token or "", cfg.yookassa_secret_key, cfg.webhook_secret,
                    base64.b64encode(cfg.data_key).decode()])
    web.run_app(create_app(cfg), host=cfg.host, port=cfg.port, access_log_format='%a "%r" %s %b %Tfs')


if __name__ == "__main__":
    main()
