from __future__ import annotations

import os

import pytest

from signum_market.crypto import Cipher, DecryptError


def test_roundtrip_and_random_nonce():
    c = Cipher(os.urandom(32))
    a = c.encrypt("пароль", "off_1")
    b = c.encrypt("пароль", "off_1")
    assert a != b and a[0] == 1
    assert c.decrypt(a, "off_1") == "пароль"


def test_tamper_detected():
    c = Cipher(os.urandom(32))
    blob = bytearray(c.encrypt("secret", "off_1"))
    for index in (0, 5, len(blob) - 1):
        tampered = bytearray(blob)
        tampered[index] ^= 0x01
        with pytest.raises(DecryptError):
            c.decrypt(bytes(tampered), "off_1")


def test_associated_data_binds_record():
    c = Cipher(os.urandom(32))
    blob = c.encrypt("secret", "off_1")
    with pytest.raises(DecryptError):
        c.decrypt(blob, "off_2")


def test_wrong_key_and_short_blob():
    blob = Cipher(os.urandom(32)).encrypt("secret", "x")
    with pytest.raises(DecryptError):
        Cipher(os.urandom(32)).decrypt(blob, "x")
    with pytest.raises(DecryptError):
        Cipher(os.urandom(32)).decrypt(b"\x01short", "x")
    with pytest.raises(ValueError):
        Cipher(b"short")


async def test_credentials_stored_encrypted(market):
    offer = await market.make_offer(password="Very-Secret-42")
    row = market.db("SELECT * FROM apple_accounts WHERE id = ?", (offer["account_id"],))[0]
    assert b"Very-Secret-42" not in row["credentials_enc"]
    assert b"seller.mail" not in row["credentials_enc"]
    assert row["apple_id_masked"] == "se***@icloud.com"
    # Блоб привязан к аккаунту: под другим id не расшифровывается.
    from signum_market import repo
    from signum_market.crypto import DecryptError

    assert repo.decrypt_credentials(market.ctx.cipher, row["id"], row["credentials_enc"])[1] == "Very-Secret-42"
    with pytest.raises(DecryptError):
        repo.decrypt_credentials(market.ctx.cipher, "acc_other", row["credentials_enc"])
