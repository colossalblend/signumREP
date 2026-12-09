"""Конфигурация из переменных окружения."""

from __future__ import annotations

import base64
import binascii
import functools
import hashlib
import ipaddress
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


LOOPBACK = ("127.0.0.0/8", "::1/128")


@functools.lru_cache(maxsize=8)
def _networks(items: tuple[str, ...]) -> tuple[ipaddress.IPv4Network | ipaddress.IPv6Network, ...]:
    return tuple(ipaddress.ip_network(i, strict=False) for i in items)


def parse_trusted_proxies(raw: str) -> tuple[str, ...]:
    out: list[str] = []
    for part in raw.replace(";", ",").replace(" ", ",").split(","):
        part = part.strip()
        if not part:
            continue
        try:
            net = ipaddress.ip_network(part, strict=False)
        except ValueError as exc:
            raise ConfigError(f"MINIAPP_TRUSTED_PROXIES: некорректный адрес {part!r}") from exc
        if net.prefixlen == 0:
            raise ConfigError("MINIAPP_TRUSTED_PROXIES: доверять всему интернету нельзя")
        out.append(str(net))
    return tuple(out)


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
    payout_details: RateLimit = RateLimit(60, 3600)   # раскрытие реквизитов выплат админом


ADMIN_NOTIFY_MODES = ("important", "all", "off")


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
    trust_proxy: bool = False                  # устарело: = доверять только 127.0.0.1/::1
    trusted_proxies: tuple[str, ...] = ()      # CIDR прокси, чьему X-Forwarded-For можно верить
    run_background_tasks: bool = True
    seed_demo: bool = False
    rate_limits: RateLimits = field(default_factory=RateLimits)
    payments: str = "yookassa"                 # "yookassa" (RUB) | "stars" (XTR)
    bot_username: str = ""
    rolly_key: str = field(default="", repr=False)
    rolly_secret: str = field(default="", repr=False)
    yookassa_shop_id: str = ""
    yookassa_secret_key: str = ""
    yookassa_ip_check: bool = True
    ipatool_driver: str = "real"               # "real" | "fake"
    ipatool_bin: str = "ipatool"
    ipatool_home: str = ""                     # каталог сессий (0700), вне веб-корня
    auto_publish: bool = False
    payout_min: int = 1000                     # минимальная сумма заявки на вывод
    payout_max_pending: int = 3               # заявок pending/processing одновременно на продавца
    admin_notify: str = "important"           # уведомления админам: important | all | off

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
    payouts_per_hour: int = 5                 # новых заявок на вывод в час на продавца
    max_payout_destinations: int = 20         # сохранённых реквизитов на продавца
    idempotency_ttl: int = 24 * 3600

    @property
    def proxy_networks(self) -> tuple[ipaddress.IPv4Network | ipaddress.IPv6Network, ...]:
        if self.trusted_proxies:
            return _networks(self.trusted_proxies)
        return _networks(LOOPBACK) if self.trust_proxy else ()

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
        rolly_key = env.get("MINIAPP_ROLLYPAY_API_KEY", "").strip()
        rolly_secret = env.get("MINIAPP_ROLLYPAY_SIGNING_SECRET", "").strip()
        if payments == "rollypay" and not (rolly_key and rolly_secret):
            raise ConfigError("RollyPay требует API-ключ и секрет подписи")
        if payments not in ("yookassa", "stars", "rollypay"):
            raise ConfigError("MINIAPP_PAYMENTS: yookassa, rollypay или stars")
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
        static_root = Path(static_dir).resolve()
        for name, value in (("MINIAPP_IPATOOL_HOME", ipatool_home), ("MINIAPP_DB_PATH", db_path)):
            if Path(value).resolve().is_relative_to(static_root):
                raise ConfigError(f"{name} не может лежать внутри каталога статики ({static_root})")

        payout_min = _int(env, "MINIAPP_PAYOUT_MIN", 1000)
        if not 1 <= payout_min <= 10_000_000:
            raise ConfigError("MINIAPP_PAYOUT_MIN должен быть от 1 до 10000000")
        payout_max_pending = _int(env, "MINIAPP_PAYOUT_MAX_PENDING", 3)
        if not 1 <= payout_max_pending <= 100:
            raise ConfigError("MINIAPP_PAYOUT_MAX_PENDING должен быть от 1 до 100")

        admin_notify = env.get("MINIAPP_ADMIN_NOTIFY", "").strip().lower() or "important"
        if admin_notify not in ADMIN_NOTIFY_MODES:
            raise ConfigError("MINIAPP_ADMIN_NOTIFY: important, all или off")

        if dev:
            _check_dev_mode(env, bot_token, secret_key)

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
            trusted_proxies=parse_trusted_proxies(env.get("MINIAPP_TRUSTED_PROXIES", "")),
            seed_demo=dev and _bool(env.get("MINIAPP_SEED_DEMO", "1")),
            payments=payments, rolly_key=rolly_key, rolly_secret=rolly_secret,
            bot_username=env.get("MINIAPP_BOT_USERNAME", "").strip().lstrip("@"),
            yookassa_shop_id=shop_id,
            yookassa_secret_key=secret_key,
            yookassa_ip_check=_bool(env.get("MINIAPP_YOOKASSA_IP_CHECK", "1")),
            ipatool_driver=driver,
            ipatool_bin=env.get("MINIAPP_IPATOOL_BIN", "").strip() or "ipatool",
            ipatool_home=ipatool_home,
            auto_publish=_bool(env.get("MINIAPP_AUTO_PUBLISH", "0")),
            payout_min=max(1000, payout_min) if payments != "stars" else payout_min,
            payout_max_pending=payout_max_pending,
            admin_notify=admin_notify,
        )


def _check_dev_mode(env: dict[str, str], bot_token: str | None, yookassa_secret: str) -> None:
    """MINIAPP_DEV=1 открывает /dev/orders/{id}/mark-paid (оплата без денег) и фейковый вход в Apple ID.
    С боевыми ключами ЮKassa такой сервер не запускается; прочие признаки прода — громкое предупреждение."""
    if yookassa_secret.startswith("live_") and not _bool(env.get("MINIAPP_DEV_ALLOW_LIVE", "0")):
        raise ConfigError("MINIAPP_DEV=1 с боевым ключом ЮKassa (live_…) запрещён: dev-маршрут "
                          "отметит заказ оплаченным без денег. Уберите MINIAPP_DEV в проде.")
    signs = []
    if bot_token:
        signs.append("BOT_TOKEN")
    if yookassa_secret:
        signs.append("ключ ЮKassa")
    public = env.get("MINIAPP_PUBLIC_URL", "").strip()
    if public.startswith("https://") and not any(h in public for h in ("localhost", "127.0.0.1", ".local")):
        signs.append("публичный MINIAPP_PUBLIC_URL")
    if signs:
        log.warning("!!! MINIAPP_DEV=1 при боевых настройках (%s): включены dev-маршруты оплаты без денег. "
                    "НЕ ИСПОЛЬЗУЙТЕ В ПРОДЕ !!!", ", ".join(signs))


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

