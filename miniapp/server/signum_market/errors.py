"""Ошибки API в форме контракта: {"error": {"code", "message"}}."""

from __future__ import annotations

import json

from aiohttp import web


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str, headers: dict[str, str] | None = None):
        super().__init__(f"{status} {code}: {message}")
        self.status = status
        self.code = code
        self.message = message
        self.headers = headers or {}


def error_response(status: int, code: str, message: str, headers: dict[str, str] | None = None) -> web.Response:
    return web.json_response({"error": {"code": code, "message": message}}, status=status, headers=headers,
                             dumps=lambda d: json.dumps(d, ensure_ascii=False))


def bad_request(message: str = "Некорректный запрос") -> ApiError:
    return ApiError(400, "bad_request", message)


def unauthorized(message: str = "Требуется вход через Telegram") -> ApiError:
    return ApiError(401, "unauthorized", message)


def forbidden(message: str = "Недостаточно прав") -> ApiError:
    return ApiError(403, "forbidden", message)


def banned() -> ApiError:
    return ApiError(403, "banned", "Ваш аккаунт заблокирован администрацией")


def not_found(message: str = "Не найдено") -> ApiError:
    return ApiError(404, "not_found", message)


def conflict(message: str, code: str = "conflict") -> ApiError:
    return ApiError(409, code, message)


def validation(message: str) -> ApiError:
    return ApiError(422, "validation", message)


def rate_limited(retry_after: float) -> ApiError:
    seconds = max(1, int(retry_after + 0.999))
    return ApiError(429, "rate_limited", f"Слишком много запросов. Повторите через {seconds} с",
                    headers={"Retry-After": str(seconds)})


def upstream(message: str = "Telegram временно недоступен, попробуйте ещё раз") -> ApiError:
    return ApiError(503, "telegram_unavailable", message)
