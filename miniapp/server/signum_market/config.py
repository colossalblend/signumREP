"""Конфигурация из переменных окружения."""

from __future__ import annotations

import base64
import binascii
import hashlib
import logging
import os
from dataclasses import dataclass, field
from pathlib import Path

log = logging.getLogger(__name__)

# Токен, которым в режиме разработки (MINIAPP_DEV=1 без BOT_TOKEN) подписывается
# initData. tools/make_initdata.py использует его по умолчанию.
DEV_BOT_TOKEN = "123456:DEV-signum-market-local-token"

_PACKAGE_DIR = Path(__file__).resolve().parent
_DEFAULT_STATIC = (_PACKAGE_DIR.parent.parent / "web" / "dist").resolve()


class ConfigError(RuntimeError):
    pass


@dataclass(frozen=True)
class RateLimit:
    limit: int
    window: float  # секунды


@dataclass(frozen=True)
class RateLimits:
    ip: RateLimit = RateLimit(300, 60)
    user: RateLimit = RateLimit(120, 60)
    orders: RateLimit = RateLimit(10, 60)
    reveal: RateLimit = RateLimit(10, 60)
    twofa: RateLimit = RateLimit(10, 60)
    accounts: RateLimit = RateLimit(20, 60)
    auth_fail: RateLimit = RateLimit(30, 60)


@dataclass(frozen=True)
class Config:
    bot_token: str | None
    data_key: bytes
    db_path: str
    admin_ids: frozenset[int] = frozenset()
    initdata_ttl: int = 3600
    webhook_secret: str = ""
    public_url: str = ""
    commission_percent: int = 10
    dev: bool = False
    allowed_origin: str = ""
    static_dir: str = str(_DEFAULT_STATIC)
    host: str = "127.0.0.1"
    port: int = 8080
    trust_proxy: bool = False
    run_background_tasks: bool = True
    seed_demo: bool = False
    rate_limits: RateLimits = field(default_factory=RateLimits)
    payments: str = "yookassa"                 # "yookassa" (RUB) | "stars" (XTR)
    bot_username: str = ""
    yookassa_shop_id: str = ""
    yookassa_secret_key: str = ""
    yookassa_ip_check: bool = True
    ipatool_driver: str = "real"               # "real" | "fake"
    ipatool_bin: str = "ipatool"
    ipatool_home: str = ""                     # каталог сессий (0700), вне веб-корня
    auto_publish: bool = False

    # Бизнес-константы (не из окружения, но в одном месте)
    order_payment_ttl: int = 15 * 60          # ожидание оплаты (pay_until)
    access_window: int = 24 * 3600            # окно доступа к данным после оплаты
    twofa_wait_ttl: int = 10 * 60             # сколько продавец может ответить на запрос
    twofa_code_ttl: int = 5 * 60              # сколько покупатель видит код
    twofa_min_interval: int = 60              # не чаще 1 запроса в 60 с
    twofa_max_per_order: int = 5
    max_pending_orders_per_buyer: int = 3
    max_accounts_per_seller: int = 20
    login_attempts_per_hour: int = 5
    idempotency_ttl: int = 24 * 3600

    @property
    def currency(self) -> str:
        return "XTR" if self.payments == "stars" else "RUB"

    @property
    def auth_bot_token(self) -> str:
        """Токен, которым проверяется initData."""
        if self.bot_token:
            return self.bot_token
        if self.dev:
            return DEV_BOT_TOKEN
        raise ConfigError("BOT_TOKEN не задан")

    @staticmethod
    def from_env(env: dict[str, str] | None = None) -> "Config":
        env = dict(os.environ if env is None else env)
        dev = _bool(env.get("MINIAPP_DEV", "0"))
        bot_token = env.get("BOT_TOKEN", "").strip() or None
        if not bot_token and not dev:
            raise ConfigError("BOT_TOKEN обязателен (или MINIAPP_DEV=1 для локальной разработки)")

        raw_key = env.get("MINIAPP_DATA_KEY", "").strip()
        if raw_key:
            data_key = parse_data_key(raw_key)
        elif dev:
            log.warning("MINIAPP_DATA_KEY не задан: используется НЕБЕЗОПАСНЫЙ ключ разработки")
            data_key = hashlib.sha256(b"signum-market-dev-key").digest()
        else:
            raise ConfigError("MINIAPP_DATA_KEY обязателен (32 байта в base64)")

        admin_ids: set[int] = set()
        for part in env.get("MINIAPP_ADMIN_IDS", "").replace(";", ",").split(","):
            part = part.strip()
            if not part:
                continue
            if not part.lstrip("-").isdigit():
                raise ConfigError(f"MINIAPP_ADMIN_IDS: некорректный id {part!r}")
            admin_ids.add(int(part))

        webhook_secret = env.get("MINIAPP_WEBHOOK_SECRET", "").strip()
        if webhook_secret and not all(c.isalnum() or c in "_-" for c in webhook_secret):
            raise ConfigError("MINIAPP_WEBHOOK_SECRET: допустимы только A-Z, a-z, 0-9, _ и -")
        if not webhook_secret and not dev:
            log.warning("MINIAPP_WEBHOOK_SECRET не задан: вебхук будет отвечать 401")

        commission = _int(env, "MINIAPP_COMMISSION_PERCENT", 10)
        if not 0 <= commission <= 100:
            raise ConfigError("MINIAPP_COMMISSION_PERCENT должен быть в диапазоне 0..100")

        db_path = env.get("MINIAPP_DB_PATH", "").strip() or str(_PACKAGE_DIR.parent / "data" / "market.db")
        static_dir = env.get("MINIAPP_STATIC_DIR", "").strip()
        static_dir = str(Path(static_dir).resolve()) if static_dir else str(_DEFAULT_STATIC)

        payments = env.get("MINIAPP_PAYMENTS", "yookassa").strip().lower() or "yookassa"
        if payments not in ("yookassa", "stars"):
            raise ConfigError("MINIAPP_PAYMENTS: yookassa или stars")
        shop_id = env.get("MINIAPP_YOOKASSA_SHOP_ID", "").strip()
        secret_key = env.get("MINIAPP_YOOKASSA_SECRET_KEY", "").strip()
        if payments == "yookassa" and not dev and not (shop_id and secret_key):
            raise ConfigError("Для MINIAPP_PAYMENTS=yookassa нужны MINIAPP_YOOKASSA_SHOP_ID и MINIAPP_YOOKASSA_SECRET_KEY")
        driver = env.get("MINIAPP_IPATOOL_DRIVER", "").strip().lower() or ("fake" if dev else "real")
        if driver not in ("real", "fake"):
            raise ConfigError("MINIAPP_IPATOOL_DRIVER: real или fake")
        if driver == "fake" and not dev:
            raise ConfigError("MINIAPP_IPATOOL_DRIVER=fake допустим только при MINIAPP_DEV=1")
        ipatool_home = env.get("MINIAPP_IPATOOL_HOME", "").strip() or str(Path(db_path).resolve().parent / "accounts")

        return Config(
            bot_token=bot_token,
            data_key=data_key,
            db_path=db_path,
            admin_ids=frozenset(admin_ids),
            initdata_ttl=_int(env, "MINIAPP_INITDATA_TTL", 3600),
            webhook_secret=webhook_secret,
            public_url=env.get("MINIAPP_PUBLIC_URL", "").strip().rstrip("/"),
            commission_percent=commission,
            dev=dev,
            allowed_origin=env.get("MINIAPP_ALLOWED_ORIGIN", "").strip().rstrip("/"),
            static_dir=static_dir,
            host=env.get("MINIAPP_HOST", "127.0.0.1").strip() or "127.0.0.1",
            port=_int(env, "MINIAPP_PORT", 8080),
            trust_proxy=_bool(env.get("MINIAPP_TRUST_PROXY", "0")),
            seed_demo=dev and _bool(env.get("MINIAPP_SEED_DEMO", "1")),
            payments=payments,
            bot_username=env.get("MINIAPP_BOT_USERNAME", "").strip().lstrip("@"),
            yookassa_shop_id=shop_id,
            yookassa_secret_key=secret_key,
            yookassa_ip_check=_bool(env.get("MINIAPP_YOOKASSA_IP_CHECK", "1")),
            ipatool_driver=driver,
            ipatool_bin=env.get("MINIAPP_IPATOOL_BIN", "").strip() or "ipatool",
            ipatool_home=ipatool_home,
            auto_publish=_bool(env.get("MINIAPP_AUTO_PUBLISH", "0")),
        )


def parse_data_key(raw: str) -> bytes:
    try:
        key = base64.b64decode(raw, validate=True)
    except (binascii.Error, ValueError):
        try:
            key = base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4))
        except (binascii.Error, ValueError) as exc:
            raise ConfigError("MINIAPP_DATA_KEY: не base64") from exc
    if len(key) != 32:
        raise ConfigError("MINIAPP_DATA_KEY должен содержать ровно 32 байта")
    return key


def _bool(value: str) -> bool:
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _int(env: dict[str, str], name: str, default: int) -> int:
    raw = env.get(name, "").strip()
    if not raw:
        return default
    try:
        return int(raw)
    except ValueError as exc:
        raise ConfigError(f"{name} должен быть целым числом") from exc
