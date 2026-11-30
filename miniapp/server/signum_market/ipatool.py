"""Драйверы входа в Apple ID и чтения покупок.

`RealDriver` — обёртка над бинарником ipatool, как в bot/signum_bot/ipatool.py:
каждый аккаунт живёт в своём HOME (каталог 0700 вне веб-корня), сессия лежит в
связке ключей ipatool, зашифрованной случайным паролем аккаунта
(`--keychain-passphrase`; сам пароль хранится в БД под AES-GCM). По одной
команде на аккаунт за раз.

`FakeDriver` — для MINIAPP_DEV=1 и тестов: код всегда 123456, покупки —
тестовый каталог.

Пароли и коды никогда не пишутся в лог.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import shutil
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol

log = logging.getLogger(__name__)

FAKE_CODE = "123456"

# Числовой storefront Apple → код страны (самые частые; остальные — по полю countryCode, если есть).
STOREFRONTS = {
    "143441": "US", "143469": "RU", "143480": "TR", "143444": "GB", "143443": "DE", "143442": "FR",
    "143450": "IT", "143454": "ES", "143452": "NL", "143455": "CA", "143460": "AU", "143462": "JP",
    "143466": "KR", "143465": "CN", "143467": "IN", "143517": "KZ", "143526": "BY", "143492": "UA",
    "143471": "AE", "143479": "SA", "143503": "BR", "143468": "MX", "143478": "PL", "143524": "AM",
    "143568": "UZ", "143615": "GE", "143570": "AZ", "143566": "KG",
}


class DriverError(Exception):
    """Ошибка входа или синхронизации. message — понятный человеку текст."""

    def __init__(self, message: str, *, bad_code: bool = False, relogin: bool = False):
        super().__init__(message)
        self.message = message
        self.bad_code = bad_code
        self.relogin = relogin


@dataclass
class LoginResult:
    needs_code: bool
    name: str | None = None
    storefront: str | None = None


@dataclass
class PurchasedApp:
    app_store_id: str
    bundle_id: str
    title: str
    developer: str = ""
    icon_url: str | None = None
    version: str | None = None


@dataclass
class AccountRef:
    id: str
    apple_id: str
    password: str
    session_key: str


class AccountDriver(Protocol):
    async def login(self, account: AccountRef, code: str | None = None) -> LoginResult: ...
    async def purchases(self, account: AccountRef) -> list[PurchasedApp]: ...
    async def forget(self, account_id: str) -> None: ...


# ── fake ────────────────────────────────────────────────────────────────────

@dataclass
class FakeDriver:
    """Код всегда 123456; пароль «wrong» — неверный; покупки — тестовый каталог."""

    catalog: list[PurchasedApp] = field(default_factory=list)
    logged_in: set[str] = field(default_factory=set)
    calls: list[tuple[str, str]] = field(default_factory=list)

    async def login(self, account: AccountRef, code: str | None = None) -> LoginResult:
        self.calls.append(("login", account.id))
        if account.password == "wrong":
            raise DriverError("Apple ID или пароль не подошли")
        if code is None:
            return LoginResult(needs_code=True)
        if code != FAKE_CODE:
            raise DriverError("Код не подошёл", bad_code=True)
        self.logged_in.add(account.id)
        local = account.apple_id.split("@", 1)[0].lower()
        storefront = "US" if local.endswith(".us") else "TR" if local.endswith(".tr") else "RU"
        return LoginResult(needs_code=False, name="Тестовый владелец", storefront=storefront)

    async def purchases(self, account: AccountRef) -> list[PurchasedApp]:
        self.calls.append(("purchases", account.id))
        if account.id not in self.logged_in:
            raise DriverError("Нужно войти в аккаунт заново", relogin=True)
        return list(self.catalog)

    async def forget(self, account_id: str) -> None:
        self.logged_in.discard(account_id)


# ── real ────────────────────────────────────────────────────────────────────

class RealDriver:
    def __init__(self, binary: str, home_root: str, timeout: float = 180):
        self.binary = binary
        self.root = Path(home_root)
        self.timeout = timeout
        self._locks: dict[str, asyncio.Lock] = {}

    def _home(self, account_id: str) -> Path:
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", account_id):
            raise ValueError("bad account id")
        self.root.mkdir(mode=0o700, parents=True, exist_ok=True)
        os.chmod(self.root, 0o700)
        home = self.root / account_id
        home.mkdir(mode=0o700, exist_ok=True)
        os.chmod(home, 0o700)
        return home

    async def _run(self, account: AccountRef, args: list[str], timeout: float | None = None) -> dict[str, Any]:
        home = self._home(account.id)
        env = {k: v for k, v in os.environ.items() if k in ("PATH", "LANG", "LC_ALL", "TZ", "SSL_CERT_FILE")}
        env.update(HOME=str(home), USERPROFILE=str(home))
        # ВНИМАНИЕ: ipatool принимает пароль Apple ID (-p) и пароль связки ключей только аргументами:
        # переменных окружения у него нет, а чтение из stdin возможно лишь в интерактивном режиме с
        # TTY (term.MakeRaw). Аргументы видны в /proc/<pid>/cmdline, поэтому сервис запускается
        # отдельным пользователем на машине без других пользователей, /proc смонтирован с hidepid=2
        # (см. miniapp/SECURITY.md, «Остаточные риски»).
        command = [self.binary, "--non-interactive", "--format", "json",
                   "--keychain-passphrase", account.session_key, *args]
        lock = self._locks.setdefault(account.id, asyncio.Lock())
        async with lock:
            try:
                proc = await asyncio.create_subprocess_exec(
                    *command, stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE, env=env, cwd=str(home))
            except OSError:
                log.error("ipatool binary is not available")
                raise DriverError("Вход в Apple ID сейчас недоступен. Попробуйте позже.") from None
            try:
                out, err = await asyncio.wait_for(proc.communicate(), timeout or self.timeout)
            except asyncio.TimeoutError:
                proc.kill()
                await proc.wait()
                raise DriverError("Apple долго не отвечает. Попробуйте позже.") from None
        return self._parse(out.decode("utf-8", "replace") + "\n" + err.decode("utf-8", "replace"),
                           failed=proc.returncode not in (0, None))

    @staticmethod
    def _parse(raw: str, *, failed: bool) -> dict[str, Any]:
        payloads = []
        for line in raw.splitlines():
            line = line.strip()
            if line.startswith("{"):
                try:
                    item = json.loads(line)
                except ValueError:
                    continue
                if isinstance(item, dict):
                    payloads.append(item)
        for item in payloads:
            if item.get("level") == "error" or item.get("success") is False:
                raise _classify(str(item.get("error") or item.get("message") or ""), raw)
        for item in reversed(payloads):
            if item.get("success") is True or len(item) > 2:
                return item
        if failed or not payloads:
            raise _classify("", raw)
        return payloads[-1]

    async def login(self, account: AccountRef, code: str | None = None) -> LoginResult:
        args = ["auth", "login", "-e", account.apple_id, "-p", account.password]
        if code:
            args += ["--auth-code", code]
        try:
            await self._run(account, args)
        except DriverError as exc:
            if not code and _looks_like_2fa(exc):
                return LoginResult(needs_code=True)
            raise
        name, storefront = None, None
        try:
            info = await self._run(account, ["auth", "info"], timeout=60)
            name = _str(info, "name", "displayName")
            storefront = _storefront(info)
        except DriverError:
            pass
        return LoginResult(needs_code=False, name=name, storefront=storefront)

    async def purchases(self, account: AccountRef) -> list[PurchasedApp]:
        apps: list[PurchasedApp] = []
        seen: set[str] = set()
        for page in range(1, 31):
            data = await self._run(account, ["list-purchases", "-p", str(page), "-l", "100"], timeout=120)
            items = data.get("apps") or data.get("purchases") or []
            if not isinstance(items, list) or not items:
                break
            for item in items:
                app = _purchase(item)
                if app and app.app_store_id not in seen:
                    seen.add(app.app_store_id)
                    apps.append(app)
            if len(items) < 100:
                break
        return apps

    async def forget(self, account_id: str) -> None:
        home = self.root / account_id
        if re.fullmatch(r"[A-Za-z0-9_-]{1,64}", account_id) and home.is_dir():
            await asyncio.to_thread(shutil.rmtree, home, True)


def _looks_like_2fa(exc: DriverError) -> bool:
    return getattr(exc, "_needs_2fa", False)


def _classify(error: str, raw: str) -> DriverError:
    text = f"{error} {raw}".lower()
    if any(k in text for k in ("2fa", "two-factor", "two factor", "auth-code", "auth code", "verification code")):
        exc = DriverError("Нужен код подтверждения")
        exc._needs_2fa = True  # type: ignore[attr-defined]
        if "invalid" in text or "incorrect" in text:
            exc = DriverError("Код не подошёл", bad_code=True)
        return exc
    if any(k in text for k in ("failed to get account", "not logged in", "keychain", "token expired")):
        return DriverError("Нужно войти в аккаунт заново", relogin=True)
    if any(k in text for k in ("password", "credentials", "invalid", "incorrect")):
        return DriverError("Apple ID или пароль не подошли")
    if "locked" in text or "disabled" in text:
        return DriverError("Apple заблокировал вход в этот аккаунт")
    return DriverError("Apple не ответил. Попробуйте позже.")


def _str(data: dict[str, Any], *keys: str) -> str | None:
    for key in keys:
        value = data.get(key)
        if isinstance(value, (str, int)) and str(value).strip():
            return str(value).strip()[:200]
    return None


def _storefront(info: dict[str, Any]) -> str | None:
    code = _str(info, "countryCode", "country")
    if code and re.fullmatch(r"[A-Za-z]{2}", code):
        return code.upper()
    raw = _str(info, "storeFront", "storefront")
    if raw:
        return STOREFRONTS.get(raw.split("-", 1)[0])
    return None


def _purchase(item: Any) -> PurchasedApp | None:
    if not isinstance(item, dict):
        return None
    store_id = _str(item, "id", "adamId", "trackId", "appId")
    bundle = _str(item, "bundleID", "bundleId", "bundle_id")
    title = _str(item, "name", "title", "trackName")
    if not store_id or not store_id.isdigit() or not bundle or not title:
        return None
    icon = _str(item, "artwork", "artworkUrl", "artworkUrl512", "icon")
    return PurchasedApp(
        app_store_id=store_id[:20],
        bundle_id=bundle[:155],
        title=title[:100],
        developer=(_str(item, "artist", "artistName", "developer", "sellerName") or "")[:100],
        icon_url=icon if icon and icon.startswith("https://") and len(icon) <= 500 else None,
        version=(_str(item, "version", "versionString") or None),
    )


def create_driver(kind: str, binary: str, home_root: str) -> AccountDriver:
    if kind == "fake":
        from .seed import fake_purchases

        return FakeDriver(catalog=fake_purchases())
    return RealDriver(binary, home_root)
