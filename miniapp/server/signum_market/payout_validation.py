"""Проверка реквизитов для вывода средств: карта, СБП, криптокошельки.

Контрольные суммы реализованы здесь же, без внешних зависимостей:
  * карта — алгоритм Луна;
  * TRC-20 (TRON) — base58check, версия 0x41;
  * TON — user-friendly адрес (36 байт в base64/base64url) с CRC16-XMODEM, либо raw `wc:<64 hex>`;
  * BTC — bech32 (BIP-173, witness v0) / bech32m (BIP-350, v1+) с префиксом bc, либо base58check
    P2PKH (0x00) / P2SH (0x05).

Функции возвращают нормализованные реквизиты (dict) или бросают PayoutDataError с коротким
понятным текстом. Сами реквизиты в тексты ошибок не попадают.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import re
from typing import Any

from . import sbp_banks


class PayoutDataError(ValueError):
    def __init__(self, message: str):
        super().__init__(message)
        self.message = message


CRYPTO_NETWORKS: dict[str, dict[str, str]] = {
    "USDT_TRC20": {"label": "USDT · сеть TRON (TRC-20)", "short": "USDT TRC-20",
                   "hint": "Адрес в сети TRON: начинается с T, 34 символа"},
    "USDT_BEP20": {"label":"USDT BEP-20", "short":"USDT BEP-20", "hint":"BNB Smart Chain · 0x и 40 знаков"},
    "USDT_ERC20": {"label":"USDT ERC-20", "short":"USDT ERC-20", "hint":"Ethereum · 0x и 40 знаков"},
    "ETH": {"label":"ETH", "short":"ETH", "hint":"Ethereum · 0x и 40 знаков"},
    "USDT_TON": {"label": "USDT · сеть TON", "short": "USDT TON",
                 "hint": "Адрес кошелька TON: 48 символов, обычно начинается с UQ или EQ"},
    "TON": {"label": "Toncoin · сеть TON", "short": "TON",
            "hint": "Адрес кошелька TON: 48 символов, обычно начинается с UQ или EQ"},
    "BTC": {"label": "Bitcoin · сеть Bitcoin", "short": "BTC",
            "hint": "Адрес начинается с bc1, 1 или 3"},
}

NETWORK_ERRORS = {
    **{key: "Проверьте адрес 0x для " + key for key in ("USDT_BEP20","USDT_ERC20","ETH")},
    "USDT_TRC20": "Адрес не похож на USDT TRC-20",
    "USDT_TON": "Адрес не похож на кошелёк TON",
    "TON": "Адрес не похож на кошелёк TON",
    "BTC": "Адрес не похож на Bitcoin",
}


# ── base58 ──────────────────────────────────────────────────────────────────

B58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
_B58_INDEX = {ch: i for i, ch in enumerate(B58_ALPHABET)}


def b58decode(text: str) -> bytes:
    num = 0
    for ch in text:
        index = _B58_INDEX.get(ch)
        if index is None:
            raise ValueError("not base58")
        num = num * 58 + index
    body = num.to_bytes((num.bit_length() + 7) // 8, "big") if num else b""
    pad = len(text) - len(text.lstrip("1"))
    return b"\x00" * pad + body


def b58encode(data: bytes) -> str:
    num = int.from_bytes(data, "big")
    out = ""
    while num:
        num, rem = divmod(num, 58)
        out = B58_ALPHABET[rem] + out
    pad = len(data) - len(data.lstrip(b"\x00"))
    return "1" * pad + out


def _dsha256(data: bytes) -> bytes:
    return hashlib.sha256(hashlib.sha256(data).digest()).digest()


def b58check_decode(text: str) -> bytes | None:
    """Полезная нагрузка (с байтом версии) или None, если контрольная сумма не сошлась."""
    try:
        raw = b58decode(text)
    except ValueError:
        return None
    if len(raw) < 5:
        return None
    payload, checksum = raw[:-4], raw[-4:]
    return payload if _dsha256(payload)[:4] == checksum else None


def b58check_encode(payload: bytes) -> str:
    return b58encode(payload + _dsha256(payload)[:4])


# ── bech32 / bech32m ────────────────────────────────────────────────────────

BECH32_CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"
BECH32_CONST = 1
BECH32M_CONST = 0x2BC830A3


def _bech32_polymod(values: list[int]) -> int:
    gen = (0x3B6A57B2, 0x26508E6D, 0x1EA119FA, 0x3D4233DD, 0x2A1462B3)
    chk = 1
    for value in values:
        top = chk >> 25
        chk = (chk & 0x1FFFFFF) << 5 ^ value
        for i in range(5):
            chk ^= gen[i] if (top >> i) & 1 else 0
    return chk


def _hrp_expand(hrp: str) -> list[int]:
    return [ord(c) >> 5 for c in hrp] + [0] + [ord(c) & 31 for c in hrp]


def bech32_decode(text: str) -> tuple[str, list[int], int] | None:
    """(hrp, data без контрольной суммы, константа) или None."""
    if any(ord(c) < 33 or ord(c) > 126 for c in text):
        return None
    if text.lower() != text and text.upper() != text:
        return None
    text = text.lower()
    pos = text.rfind("1")
    if pos < 1 or pos + 7 > len(text) or len(text) > 90:
        return None
    hrp = text[:pos]
    try:
        data = [BECH32_CHARSET.index(c) for c in text[pos + 1:]]
    except ValueError:
        return None
    const = _bech32_polymod(_hrp_expand(hrp) + data)
    if const not in (BECH32_CONST, BECH32M_CONST):
        return None
    return hrp, data[:-6], const


def bech32_encode(hrp: str, data: list[int], const: int) -> str:
    values = _hrp_expand(hrp) + data
    polymod = _bech32_polymod(values + [0] * 6) ^ const
    checksum = [(polymod >> 5 * (5 - i)) & 31 for i in range(6)]
    return hrp + "1" + "".join(BECH32_CHARSET[d] for d in data + checksum)


def convertbits(data: list[int] | bytes, frombits: int, tobits: int, pad: bool) -> list[int] | None:
    acc = bits = 0
    out: list[int] = []
    maxv = (1 << tobits) - 1
    for value in data:
        if value < 0 or value >> frombits:
            return None
        acc = (acc << frombits) | value
        bits += frombits
        while bits >= tobits:
            bits -= tobits
            out.append((acc >> bits) & maxv)
    if pad:
        if bits:
            out.append((acc << (tobits - bits)) & maxv)
    elif bits >= frombits or ((acc << (tobits - bits)) & maxv):
        return None
    return out


def segwit_decode(hrp: str, address: str) -> tuple[int, bytes] | None:
    decoded = bech32_decode(address)
    if decoded is None or decoded[0] != hrp or not decoded[1]:
        return None
    _hrp, data, const = decoded
    version = data[0]
    program = convertbits(data[1:], 5, 8, False)
    if program is None or not 2 <= len(program) <= 40 or version > 16:
        return None
    if version == 0 and len(program) not in (20, 32):
        return None
    if (version == 0) != (const == BECH32_CONST):
        return None  # v0 — только bech32, v1+ — только bech32m
    return version, bytes(program)


def segwit_encode(hrp: str, version: int, program: bytes) -> str:
    const = BECH32_CONST if version == 0 else BECH32M_CONST
    return bech32_encode(hrp, [version] + (convertbits(program, 8, 5, True) or []), const)


# ── CRC16-XMODEM (TON) ──────────────────────────────────────────────────────

def crc16_xmodem(data: bytes) -> int:
    crc = 0
    for byte in data:
        crc ^= byte << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) if crc & 0x8000 else (crc << 1)
            crc &= 0xFFFF
    return crc


# ── проверки адресов ────────────────────────────────────────────────────────

def is_trc20_address(address: str) -> bool:
    if len(address) != 34 or not address.startswith("T"):
        return False
    payload = b58check_decode(address)
    return payload is not None and len(payload) == 21 and payload[0] == 0x41


_TON_RAW_RE = re.compile(r"^(0|-1):[0-9a-fA-F]{64}$")
_TON_FRIENDLY_RE = re.compile(r"^[A-Za-z0-9+/_-]{48}$")


def ton_address_error(address: str) -> str | None:
    """None — адрес подходит; иначе текст ошибки."""
    if _TON_RAW_RE.match(address):
        return None
    if not _TON_FRIENDLY_RE.match(address):
        return NETWORK_ERRORS["TON"]
    if ("+" in address or "/" in address) and ("-" in address or "_" in address):
        return NETWORK_ERRORS["TON"]
    try:
        raw = base64.urlsafe_b64decode(address.replace("+", "-").replace("/", "_"))
    except (binascii.Error, ValueError):
        return NETWORK_ERRORS["TON"]
    if len(raw) != 36:
        return NETWORK_ERRORS["TON"]
    flags, workchain = raw[0], raw[1]
    if crc16_xmodem(raw[:34]) != int.from_bytes(raw[34:], "big"):
        return NETWORK_ERRORS["TON"]
    if flags & 0x80:
        return "Это адрес тестовой сети TON"
    if flags not in (0x11, 0x51) or workchain not in (0x00, 0xFF):
        return NETWORK_ERRORS["TON"]
    return None


def is_ton_address(address: str) -> bool:
    return ton_address_error(address) is None


def is_btc_address(address: str) -> bool:
    if address[:3].lower() == "bc1":
        return segwit_decode("bc", address) is not None
    if not 25 <= len(address) <= 35 or address[0] not in "13":
        return False
    payload = b58check_decode(address)
    return payload is not None and len(payload) == 21 and payload[0] in (0x00, 0x05)


# ── карта ───────────────────────────────────────────────────────────────────

def luhn_ok(digits: str) -> bool:
    total = 0
    for i, ch in enumerate(reversed(digits)):
        d = ord(ch) - 48
        if i % 2:
            d *= 2
            if d > 9:
                d -= 9
        total += d
    return total % 10 == 0


def _clean_name(value: Any, *, max_len: int, min_len: int, error: str, allow_dot: bool) -> str:
    if not isinstance(value, str):
        raise PayoutDataError(error)
    value = " ".join(value.split())
    if not min_len <= len(value) <= max_len:
        raise PayoutDataError(error)
    allowed_punct = " -." if allow_dot else " -"
    if any(not (ch.isalpha() or ch in allowed_punct) for ch in value) or not any(ch.isalpha() for ch in value):
        raise PayoutDataError(error)
    return value


def normalize_card(number: Any, holder: Any = None) -> dict[str, Any]:
    if not isinstance(number, str) or len(number) > 40:
        raise PayoutDataError("Проверьте номер карты")
    digits = re.sub(r"[\s-]", "", number)
    if not digits.isascii() or not digits.isdigit() or not 16 <= len(digits) <= 19 or not luhn_ok(digits):
        raise PayoutDataError("Проверьте номер карты")
    out: dict[str, Any] = {"method": "card", "number": digits}
    if holder is not None and (not isinstance(holder, str) or holder.strip()):
        out["holder"] = _clean_name(holder, max_len=60, min_len=1, allow_dot=False,
                                    error="Имя владельца — только буквы, до 60 символов")
    return out


# ── СБП ─────────────────────────────────────────────────────────────────────

def normalize_phone(phone: Any) -> str:
    if not isinstance(phone, str) or len(phone) > 32:
        raise PayoutDataError("Проверьте номер телефона")
    compact = re.sub(r"[\s()\-]", "", phone)
    if compact.startswith("+"):
        if not compact.startswith("+7"):
            raise PayoutDataError("Нужен российский номер: +7…")
        compact = compact[1:]
    if not compact.isascii() or not compact.isdigit():
        raise PayoutDataError("Проверьте номер телефона")
    if len(compact) == 11 and compact[0] in "78":
        compact = compact[1:]
    if len(compact) != 10 or compact[0] in "0":
        raise PayoutDataError("Проверьте номер телефона")
    return "+7" + compact


def normalize_sbp(phone: Any, bank_id: Any, recipient: Any) -> dict[str, Any]:
    normalized = normalize_phone(phone)
    if not isinstance(bank_id, str) or not bank_id:
        raise PayoutDataError("Выберите банк")
    bank = sbp_banks.get(bank_id)
    if bank is None:
        raise PayoutDataError("Выберите банк из списка")
    name = _clean_name(recipient, max_len=80, min_len=2, allow_dot=True,
                       error="Проверьте имя получателя: 2–80 букв")
    return {"method": "sbp", "phone": normalized, "bank_id": bank["id"], "bank_name": bank["name"],
            "recipient": name}


# ── крипта ──────────────────────────────────────────────────────────────────

def normalize_crypto(network: Any, address: Any, memo: Any = None) -> dict[str, Any]:
    if network not in CRYPTO_NETWORKS:
        raise PayoutDataError("Выберите сеть")
    if not isinstance(address, str):
        raise PayoutDataError(NETWORK_ERRORS[network])
    address = address.strip()
    if not address or len(address) > 100:
        raise PayoutDataError(NETWORK_ERRORS[network])
    if network in ("USDT_BEP20", "USDT_ERC20", "ETH"):
        if not re.fullmatch(r"0x[0-9a-fA-F]{40}", address) or int(address[2:],16) == 0:
            raise PayoutDataError(NETWORK_ERRORS[network])
    elif network == "USDT_TRC20":
        if not is_trc20_address(address):
            raise PayoutDataError(NETWORK_ERRORS[network])
    elif network in ("USDT_TON", "TON"):
        error = ton_address_error(address)
        if error:
            raise PayoutDataError(error if network == "TON" or "тестовой" in error else NETWORK_ERRORS[network])
        if address[1] == ":" or address[2] == ":":
            address = address.lower()
    else:
        if not is_btc_address(address):
            raise PayoutDataError(NETWORK_ERRORS[network])
        if address[:3].lower() == "bc1":
            address = address.lower()
    out: dict[str, Any] = {"method": "crypto", "network": network, "address": address}
    if memo is not None and not (isinstance(memo, str) and not memo.strip()):
        if network not in ("USDT_TON", "TON"):
            raise PayoutDataError("Комментарий (memo) нужен только для сети TON")
        if not isinstance(memo, str):
            raise PayoutDataError("Комментарий — до 120 символов")
        memo = memo.strip()
        if len(memo) > 120 or any(not ch.isprintable() for ch in memo):
            raise PayoutDataError("Комментарий — до 120 символов")
        out["memo"] = memo
    return out


# ── маски ───────────────────────────────────────────────────────────────────

def mask_phone(phone: str) -> str:
    return f"+7 ••• •••-{phone[-4:-2]}-{phone[-2:]}"


def label_for(dest: dict[str, Any]) -> str:
    method = dest["method"]
    if method == "card":
        return f"Карта •••• {dest['number'][-4:]}"
    if method == "sbp":
        return f"СБП · {dest['bank_name']} · {mask_phone(dest['phone'])}"
    address = dest["address"]
    short = CRYPTO_NETWORKS[dest["network"]]["short"]
    return f"{short} · {address[:4]}…{address[-4:]}"


def identity(dest: dict[str, Any]) -> str:
    """Что считается «теми же реквизитами» для сохранённых (без имени владельца/получателя)."""
    method = dest["method"]
    if method == "card":
        return f"card|{dest['number']}"
    if method == "sbp":
        return f"sbp|{dest['phone']}|{dest['bank_id']}"
    return f"crypto|{dest['network']}|{dest['address']}|{dest.get('memo', '')}"


def method_title(dest_or_method: dict[str, Any] | str, network: str | None = None) -> str:
    """Название способа для бота: «карта», «СБП», «USDT TRC-20»."""
    if isinstance(dest_or_method, dict):
        method, network = dest_or_method["method"], dest_or_method.get("network")
    else:
        method = dest_or_method
    if method == "card":
        return "карта"
    if method == "sbp":
        return "СБП"
    return CRYPTO_NETWORKS.get(network or "", {}).get("short", "крипта")


