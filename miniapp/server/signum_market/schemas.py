"""Валидация тел запросов (pydantic v2). Лишние поля запрещены."""

from __future__ import annotations

import re
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, field_validator, model_validator

EMAIL_RE = re.compile(r"^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$")
STOREFRONT_RE = re.compile(r"^[A-Z]{2}$")
CODE_RE = re.compile(r"^\d{6}$")
COLOR_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")
BUNDLE_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9.-]{1,154}$")
APP_STORE_ID_RE = re.compile(r"^\d{5,12}$")
MIN_IOS_RE = re.compile(r"^\d{1,2}(\.\d{1,2}){0,2}$")
ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")

Category = Literal["social", "messenger", "finance", "media", "utilities", "games"]
Price = Annotated[StrictInt, Field(ge=1, le=100000)]


def clean_text(value: str, *, multiline: bool = False) -> str:
    allowed = {"\n"} if multiline else set()
    if any((not ch.isprintable()) and ch not in allowed for ch in value):
        raise ValueError("недопустимые символы")
    return value.strip()


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_max_length=4000)


def _text(min_len: int, max_len: int, *, multiline: bool = False):
    def validator(cls, value: str) -> str:  # noqa: ANN001
        value = clean_text(value, multiline=multiline)
        if not min_len <= len(value) <= max_len:
            raise ValueError(f"длина {min_len}–{max_len}")
        return value
    return validator


def _check_id(v: str) -> str:
    if not ID_RE.match(v):
        raise ValueError("некорректный id")
    return v


class DeviceBody(Strict):
    model: str
    ios: str

    @field_validator("model")
    @classmethod
    def v_model(cls, v: str) -> str:
        v = clean_text(v)
        if not 2 <= len(v) <= 40:
            raise ValueError("модель")
        return v

    @field_validator("ios")
    @classmethod
    def v_ios(cls, v: str) -> str:
        v = v.strip()
        if not MIN_IOS_RE.match(v):
            raise ValueError("версия iOS")
        return v


class CreateOrderBody(Strict):
    offer_id: str
    device: DeviceBody

    v_offer = field_validator("offer_id")(classmethod(lambda cls, v: _check_id(v)))


class DisputeBody(Strict):
    reason: str
    v_reason = field_validator("reason")(classmethod(_text(10, 500, multiline=True)))


class SellerApplyBody(Strict):
    display_name: str
    about: str = ""
    contact: str = ""
    v_name = field_validator("display_name")(classmethod(_text(2, 40)))
    v_about = field_validator("about")(classmethod(_text(0, 500, multiline=True)))
    v_contact = field_validator("contact")(classmethod(_text(0, 100)))


def _apple_id(value: str) -> str:
    value = value.strip()
    if len(value) > 254 or not EMAIL_RE.match(value):
        raise ValueError("Apple ID должен быть почтой")
    return value


def _password(value: str) -> str:
    if not 1 <= len(value) <= 128 or any(not ch.isprintable() for ch in value):
        raise ValueError("пароль 1–128 символов")
    return value


class AccountLoginBody(Strict):
    apple_id: str
    password: str

    v_aid = field_validator("apple_id")(classmethod(lambda cls, v: _apple_id(v)))
    v_pw = field_validator("password")(classmethod(lambda cls, v: _password(v)))


class AccountPasswordBody(Strict):
    password: str

    v_pw = field_validator("password")(classmethod(lambda cls, v: _password(v)))


class AccountPatchBody(Strict):
    enabled: StrictBool


class AccountAppUpdateBody(Strict):
    selling: StrictBool
    price: Price | None = None

    @model_validator(mode="after")
    def _price_required(self) -> "AccountAppUpdateBody":
        if self.selling and self.price is None:
            raise ValueError("укажите цену")
        return self


class TwoFaAnswerBody(Strict):
    code: str

    @field_validator("code")
    @classmethod
    def _code(cls, v: str) -> str:
        if not CODE_RE.match(v):
            raise ValueError("ровно 6 цифр")
        return v


class NoteBody(Strict):
    note: str = ""
    v_note = field_validator("note")(classmethod(_text(0, 500, multiline=True)))


def _icon(value: str | None) -> str | None:
    if value is None or value == "":
        return None
    value = value.strip()
    if len(value) > 500 or not re.match(r"^https://[A-Za-z0-9.-]+(:\d+)?/[^\s\"'<>]*$", value):
        raise ValueError("ссылка https")
    return value


class _AppFields(Strict):
    @staticmethod
    def check_bundle(v: str) -> str:
        if not BUNDLE_RE.match(v):
            raise ValueError("bundle id")
        return v

    @staticmethod
    def check_store_id(v: str) -> str:
        if not APP_STORE_ID_RE.match(v):
            raise ValueError("App Store ID — 5–12 цифр")
        return v

    @staticmethod
    def check_color(v: str) -> str:
        if not COLOR_RE.match(v):
            raise ValueError("цвет #RRGGBB")
        return v.lower()

    @staticmethod
    def check_min_ios(v: str) -> str:
        if not MIN_IOS_RE.match(v):
            raise ValueError("версия iOS")
        return v


class CreateAppBody(_AppFields):
    title: str
    bundle_id: str
    app_store_id: str
    developer: str
    category: Category
    color: str
    icon_url: str | None = None
    description: str = ""
    min_ios: str = "15.0"

    v_title = field_validator("title")(classmethod(_text(1, 64)))
    v_dev = field_validator("developer")(classmethod(_text(1, 64)))
    v_desc = field_validator("description")(classmethod(_text(0, 2000, multiline=True)))
    v_bundle = field_validator("bundle_id")(classmethod(lambda cls, v: _AppFields.check_bundle(v)))
    v_sid = field_validator("app_store_id")(classmethod(lambda cls, v: _AppFields.check_store_id(v)))
    v_color = field_validator("color")(classmethod(lambda cls, v: _AppFields.check_color(v)))
    v_ios = field_validator("min_ios")(classmethod(lambda cls, v: _AppFields.check_min_ios(v)))
    v_icon = field_validator("icon_url")(classmethod(lambda cls, v: _icon(v)))


class PatchAppBody(_AppFields):
    title: str | None = None
    bundle_id: str | None = None
    app_store_id: str | None = None
    developer: str | None = None
    category: Category | None = None
    color: str | None = None
    icon_url: str | None = None
    description: str | None = None
    min_ios: str | None = None
    hidden: StrictBool | None = None

    v_title = field_validator("title")(classmethod(lambda cls, v: v if v is None else _text(1, 64)(cls, v)))
    v_dev = field_validator("developer")(classmethod(lambda cls, v: v if v is None else _text(1, 64)(cls, v)))
    v_desc = field_validator("description")(
        classmethod(lambda cls, v: v if v is None else _text(0, 2000, multiline=True)(cls, v)))
    v_bundle = field_validator("bundle_id")(classmethod(lambda cls, v: v if v is None else _AppFields.check_bundle(v)))
    v_sid = field_validator("app_store_id")(classmethod(lambda cls, v: v if v is None else _AppFields.check_store_id(v)))
    v_color = field_validator("color")(classmethod(lambda cls, v: v if v is None else _AppFields.check_color(v)))
    v_ios = field_validator("min_ios")(classmethod(lambda cls, v: v if v is None else _AppFields.check_min_ios(v)))
    v_icon = field_validator("icon_url")(classmethod(lambda cls, v: _icon(v)))

    @model_validator(mode="after")
    def _not_empty(self) -> "PatchAppBody":
        if not self.model_fields_set:
            raise ValueError("нет полей для изменения")
        for name in self.model_fields_set:
            if name != "icon_url" and getattr(self, name) is None:
                raise ValueError(f"поле {name} не может быть null")
        return self


# ── вывод средств ───────────────────────────────────────────────────────────
# Поля реквизитов здесь только по типу: содержательная проверка (Луна, контрольные суммы адресов,
# справочник банков) — в payout_validation, с понятными текстами ошибок.

class PayoutCardIn(Strict):
    number: str = Field(max_length=40)
    holder: str | None = Field(default=None, max_length=100)


class PayoutSbpIn(Strict):
    phone: str = Field(max_length=32)
    bank_id: str = Field(max_length=32)
    recipient: str = Field(max_length=120)


class PayoutCryptoIn(Strict):
    network: str = Field(max_length=16)
    address: str = Field(max_length=120)
    memo: str | None = Field(default=None, max_length=200)


class CreatePayoutBody(Strict):
    method: Literal["card", "sbp", "crypto"]
    amount: StrictInt
    saved_destination_id: str | None = None
    card: PayoutCardIn | None = None
    sbp: PayoutSbpIn | None = None
    crypto: PayoutCryptoIn | None = None
    save: StrictBool | None = None

    @field_validator("saved_destination_id")
    @classmethod
    def v_saved(cls, v: str | None) -> str | None:
        return None if v is None else _check_id(v)


class PayoutPaidBody(Strict):
    tx_ref: str | None = None
    note: str | None = None

    v_tx_ref = field_validator("tx_ref")(classmethod(
        lambda cls, v: None if v is None or not v.strip() else _text(1, 200)(cls, v)))
    v_note = field_validator("note")(classmethod(
        lambda cls, v: None if v is None or not v.strip() else _text(1, 300, multiline=True)(cls, v)))


class PayoutRejectBody(Strict):
    note: str
    v_note = field_validator("note")(classmethod(_text(3, 300, multiline=True)))
