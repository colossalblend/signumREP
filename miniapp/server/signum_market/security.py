"""Middleware: заголовки безопасности, CORS, ошибки, ограничения тела, initData, частота."""

from __future__ import annotations

import ipaddress
import logging
from typing import Awaitable, Callable

from aiohttp import web

from . import repo
from .auth import InitDataError, validate_init_data
from .context import Context, ctx, handler_attr
from .errors import ApiError, banned, error_response, rate_limited, unauthorized

log = logging.getLogger(__name__)

Handler = Callable[[web.Request], Awaitable[web.StreamResponse]]

API_PREFIX = "/api/v1"
MAX_BODY = 64 * 1024

# CSP для отдаваемого HTML: три директивы контракта (default-src, script-src, frame-ancestors)
# плюс те же уточнения, что в мета-теге miniapp/web/index.html (оба CSP действуют одновременно,
# поэтому они обязаны совпадать): стили-атрибуты для motion, картинки https/data (иконки
# приложений, аватары Telegram), всё остальное — только свой origin.
# script-src: только 'self' — SDK Telegram теперь лежит локально (web/public/vendor/), внешний
# https://telegram.org больше не грузится (убран блокирующий тег, см. HANDOFF/перф-задачу).
HTML_CSP = (
    "default-src 'self'; "
    "script-src 'self'; "
    "frame-ancestors https://web.telegram.org https://*.telegram.org; "
    "style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self'; connect-src 'self'; "
    "object-src 'none'; base-uri 'self'; form-action 'none'"
)
# Для JSON и прочих ответов — запрещено всё.
API_CSP = "default-src 'none'; frame-ancestors 'none'"

COMMON_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), "
                          "interest-cohort=(), browsing-topics=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
}

CORS_METHODS = "GET, POST, PATCH, DELETE, OPTIONS"
CORS_HEADERS = "Authorization, Content-Type, X-Idempotency-Key"


def is_api(request: web.Request) -> bool:
    return request.path == API_PREFIX or request.path.startswith(API_PREFIX + "/")


def _addr(value: str) -> ipaddress.IPv4Address | ipaddress.IPv6Address | None:
    try:
        addr = ipaddress.ip_address(value.strip().strip("[]"))
    except ValueError:
        return None
    if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped is not None:
        return addr.ipv4_mapped
    return addr


def _trusted(addr: ipaddress.IPv4Address | ipaddress.IPv6Address, networks: tuple) -> bool:
    return any(addr.version == net.version and addr in net for net in networks)


def client_ip(request: web.Request, networks: tuple) -> str:
    """IP клиента. X-Forwarded-For учитывается ТОЛЬКО если соединение пришло от доверенного прокси
    (MINIAPP_TRUSTED_PROXIES): идём по списку справа налево и берём первый адрес не из доверенных.
    Левые элементы списка клиент может подделать, правый добавил наш nginx. X-Real-IP не читаем:
    если прокси его не перезаписывает, клиент подставит любой адрес."""
    remote = _addr(request.remote or "")
    if remote is None:
        return request.remote or "unknown"
    if not networks or not _trusted(remote, networks):
        return str(remote)
    hops = [h for header in request.headers.getall("X-Forwarded-For", []) for h in header.split(",")]
    for hop in reversed(hops):
        addr = _addr(hop)
        if addr is None:
            break
        if not _trusted(addr, networks):
            return str(addr)
    return str(remote)


@web.middleware
async def security_middleware(request: web.Request, handler: Handler) -> web.StreamResponse:
    c: Context = ctx(request)
    origin = request.headers.get("Origin", "")
    origin_ok = bool(origin) and bool(c.cfg.allowed_origin) and origin == c.cfg.allowed_origin

    if request.method == "OPTIONS" and is_api(request):
        if origin_ok:
            response: web.StreamResponse = web.Response(status=204)
            response.headers["Access-Control-Allow-Methods"] = CORS_METHODS
            response.headers["Access-Control-Allow-Headers"] = CORS_HEADERS
            response.headers["Access-Control-Max-Age"] = "600"
        else:
            response = error_response(403, "forbidden", "Запрос с чужого сайта")
    else:
        response = await handler(request)

    headers = response.headers
    for name, value in COMMON_HEADERS.items():
        headers.setdefault(name, value)
    if "Content-Security-Policy" not in headers:
        content_type = headers.get("Content-Type", "")
        headers["Content-Security-Policy"] = HTML_CSP if content_type.startswith("text/html") else API_CSP
    if is_api(request):
        headers["Cache-Control"] = "no-store"
        headers["Pragma"] = "no-cache"
    if origin_ok and is_api(request):
        headers["Access-Control-Allow-Origin"] = origin
        headers["Access-Control-Expose-Headers"] = "Retry-After, Idempotent-Replayed"
        headers["Vary"] = "Origin"
    return response


@web.middleware
async def error_middleware(request: web.Request, handler: Handler) -> web.StreamResponse:
    try:
        return await handler(request)
    except ApiError as exc:
        return error_response(exc.status, exc.code, exc.message, exc.headers)
    except web.HTTPException as exc:
        if not is_api(request):
            if exc.status < 400:
                raise
            return web.Response(status=exc.status, text=exc.reason or "Error", content_type="text/plain")
        mapping = {
            404: ("not_found", "Не найдено"),
            405: ("method_not_allowed", "Так нельзя"),
            413: ("payload_too_large", "Слишком много данных"),
        }
        code, message = mapping.get(exc.status, ("bad_request" if exc.status < 500 else "internal",
                                                 "Не получилось выполнить запрос" if exc.status < 500 else "Что-то пошло не так. Попробуйте позже"))
        return error_response(exc.status, code, message)
    except Exception:  # noqa: BLE001
        log.exception("unhandled error on %s %s", request.method, request.path)
        return error_response(500, "internal", "Что-то пошло не так. Попробуйте позже")


@web.middleware
async def guard_middleware(request: web.Request, handler: Handler) -> web.StreamResponse:
    """Ограничение размера тела, только JSON, лимит по IP."""
    if not is_api(request):
        return await handler(request)
    c = ctx(request)
    if request.content_length is not None and request.content_length > MAX_BODY:
        raise ApiError(413, "payload_too_large", "Слишком много данных")
    if request.method in ("POST", "PATCH", "PUT", "DELETE") and (request.content_length or request.body_exists):
        if request.content_type != "application/json":
            raise ApiError(415, "unsupported_media_type", "Не получилось прочитать запрос")
    ip = client_ip(request, c.cfg.proxy_networks)
    request["sm_ip"] = ip
    if not handler_attr(request, "sm_public", False):  # вебхук Telegram защищён секретом
        retry = c.limiter.hit(f"ip:{ip}", c.cfg.rate_limits.ip)
        if retry is not None:
            raise rate_limited(retry)
    return await handler(request)


@web.middleware
async def auth_middleware(request: web.Request, handler: Handler) -> web.StreamResponse:
    if not is_api(request) or handler_attr(request, "sm_public", False):
        return await handler(request)
    if request.match_info.http_exception is not None:
        return await handler(request)  # неизвестный маршрут → 404/405

    c = ctx(request)
    header = request.headers.get("Authorization", "")
    scheme, _, init_data = header.partition(" ")
    if scheme.lower() != "tma" or not init_data:
        _count_auth_failure(request, c)
        raise unauthorized()
    try:
        parsed = validate_init_data(init_data.strip(), c.cfg.auth_bot_token, c.cfg.initdata_ttl, c.clock.now())
    except InitDataError as exc:
        _count_auth_failure(request, c)
        raise unauthorized(exc.message) from None

    def load(conn):  # noqa: ANN001, ANN202
        user = repo.upsert_user(conn, parsed.user, c.clock.now())
        return user, repo.get_seller_by_user(conn, user["id"])

    user, seller = await c.db.tx(load)
    request["sm_user"] = user
    request["sm_seller"] = seller
    if user["banned"] and not handler_attr(request, "sm_allow_banned", False):
        raise banned()

    limits = c.cfg.rate_limits
    retry = c.limiter.hit(f"user:{user['id']}", limits.user)
    if retry is None:
        bucket = handler_attr(request, "sm_bucket")
        if bucket:
            retry = c.limiter.hit(f"{bucket}:{user['id']}", getattr(limits, bucket))
    if retry is not None:
        raise rate_limited(retry)
    return await handler(request)


def _count_auth_failure(request: web.Request, c: Context) -> None:
    ip = request.get("sm_ip") or client_ip(request, c.cfg.proxy_networks)
    retry = c.limiter.hit(f"authfail:{ip}", c.cfg.rate_limits.auth_fail)
    if retry is not None:
        raise rate_limited(retry)
