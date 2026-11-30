"""Шифрование секретов (данные Apple ID, коды 2FA) — AES-256-GCM.

Формат блоба: b"\x01" (версия) + nonce (12 байт) + ciphertext||tag.
associated_data привязывает шифротекст к записи (например, offer_id), так что
подменить блоб между записями нельзя — расшифровка упадёт.
"""

from __future__ import annotations

import hashlib
import hmac
import os

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

VERSION = 1
NONCE_LEN = 12


class DecryptError(Exception):
    pass


class Cipher:
    def __init__(self, key: bytes):
        if len(key) != 32:
            raise ValueError("ключ AES-256 должен быть 32 байта")
        self._aes = AESGCM(key)
        # Отдельный подключ для псевдонимов (buyer_label), чтобы не использовать ключ шифрования напрямую.
        self._label_key = hmac.new(key, b"signum-market/label", hashlib.sha256).digest()

    def encrypt(self, plaintext: str, associated_data: str) -> bytes:
        nonce = os.urandom(NONCE_LEN)
        ct = self._aes.encrypt(nonce, plaintext.encode("utf-8"), associated_data.encode("utf-8"))
        return bytes([VERSION]) + nonce + ct

    def decrypt(self, blob: bytes, associated_data: str) -> str:
        if not blob or len(blob) < 1 + NONCE_LEN + 16:
            raise DecryptError("blob too short")
        if blob[0] != VERSION:
            raise DecryptError("unknown version")
        nonce, ct = blob[1:1 + NONCE_LEN], blob[1 + NONCE_LEN:]
        try:
            return self._aes.decrypt(nonce, ct, associated_data.encode("utf-8")).decode("utf-8")
        except InvalidTag as exc:
            raise DecryptError("authentication failed") from exc

    @property
    def label_key(self) -> bytes:
        return self._label_key

    def pseudonym(self, namespace: str, value: int | str, length: int = 4) -> str:
        digest = hmac.new(self._label_key, f"{namespace}:{value}".encode(), hashlib.sha256).hexdigest()
        return digest[:length]
