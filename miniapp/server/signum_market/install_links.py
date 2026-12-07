"""Only the configured HTTPS broker can issue installation tickets."""
import asyncio
import os
import re

from aiohttp import ClientError, ClientSession, ClientTimeout

from .errors import ApiError


def unavailable() -> ApiError:
    return ApiError(503, "install_unavailable", "Сервер установки временно недоступен")


def broker_config() -> tuple[str, str]:
    origin = os.environ.get("SIGNUM_INSTALL_ORIGIN", "").rstrip("/")
    key = os.environ.get("SIGNUM_INSTALL_KEY", "")
    if not re.fullmatch(r"https://(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,63}", origin):
        raise unavailable()
    if not re.fullmatch(r"[A-Za-z0-9_-]{43,128}", key):
        raise unavailable()
    return origin, key


async def issue_install_link(order: dict[str, str]) -> str:
    origin, key = broker_config()
    try:
        async with ClientSession(timeout=ClientTimeout(total=8), trust_env=False,
                                 auto_decompress=False) as client:
            async with client.post(
                origin + "/v1/install/tickets",
                json={**order, "ttl_seconds": 90},
                headers={"Authorization": "Bearer " + key, "Accept-Encoding": "identity"},
                allow_redirects=False,
            ) as response:
                if response.status != 201:
                    raise unavailable()
                ticket = bytearray()
                async for chunk in response.content.iter_chunked(129):
                    ticket.extend(chunk)
                    if len(ticket) > 128:
                        raise unavailable()
    except (ClientError, asyncio.TimeoutError, OSError):
        raise unavailable() from None
    if not re.fullmatch(rb"[A-Za-z0-9_-]{43,128}", ticket):
        raise unavailable()
    # The fragment is not sent in HTTP access logs or Referer headers.
    return origin + "/install#" + ticket.decode("ascii")
