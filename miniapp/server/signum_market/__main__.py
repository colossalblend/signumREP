"""Запуск: python -m signum_market"""

from __future__ import annotations

import logging
import sys

from aiohttp import web

from .app import create_app
from .config import Config, ConfigError


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    try:
        cfg = Config.from_env()
    except ConfigError as exc:
        print(f"Ошибка конфигурации: {exc}", file=sys.stderr)
        sys.exit(2)
    web.run_app(create_app(cfg), host=cfg.host, port=cfg.port, access_log_format='%a "%r" %s %b %Tfs')


if __name__ == "__main__":
    main()
