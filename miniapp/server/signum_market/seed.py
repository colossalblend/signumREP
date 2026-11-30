"""Начальные данные: каталог (из src/lib/market.ts) и демо-продавцы для MINIAPP_DEV=1."""

from __future__ import annotations

import logging
import sqlite3
from datetime import datetime, timedelta

from . import repo
from .crypto import Cipher
from .ipatool import PurchasedApp
from .timeutil import iso

log = logging.getLogger(__name__)

# id, title, bundle_id, app_store_id, developer, category, color, description
CATALOG: list[tuple[str, str, str, str, str, str, str, str]] = [
    ("vk", "ВКонтакте", "com.vk.vkclient", "564177498", "VK", "social", "#0077ff",
     "Социальная сеть: лента, сообщения, сообщества, музыка и видео."),
    ("vk-video", "VK Видео", "com.vk.vkvideo", "1446471760", "VK", "media", "#0077ff",
     "Видео, шоу и трансляции от авторов и студий."),
    ("tbank", "Т-Банк", "com.tcsbank.ib", "488573820", "Tbank", "finance", "#ffdd2d",
     "Мобильный банк: карты, переводы, вклады и инвестиции."),
    ("sber", "СберБанк Онлайн", "ru.sberbankmobile", "492224193", "Sberbank", "finance", "#21a038",
     "Банк в телефоне: платежи, переводы, кредиты и сервисы Сбера."),
    ("alfa", "Альфа-Банк", "ru.alfabank.mobile.iphone", "1453826808", "Alfa-Bank", "finance", "#ef3124",
     "Мобильный банк Альфа-Банка для частных клиентов."),
    ("vtb", "ВТБ Онлайн", "ru.vtb24.mobilebanking", "1466457427", "VTB", "finance", "#0a2973",
     "Банковские операции ВТБ: счета, карты, переводы и платежи."),
    ("happ", "Happ - Proxy Utility", "com.happproxy", "6504287215", "Happ", "utilities", "#5b6cf0",
     "Утилита для настройки прокси-подключений."),
    ("max", "MAX", "ru.oneme.app", "6480873435", "VK", "messenger", "#2d7bff",
     "Мессенджер: чаты, звонки и каналы."),
    ("vk-music", "VK Музыка", "com.uma.musicvk", "1534578419", "VK", "media", "#ff3347",
     "Музыкальный сервис VK: треки, подкасты и рекомендации."),
]

# Приложение, которого нет в каталоге: на нём проверяется автодобавление при синхронизации.
EXTRA_PURCHASE = ("6448311069", "com.openai.chat", "ChatGPT", "OpenAI")


def fake_purchases() -> list[PurchasedApp]:
    """Покупки тестового аккаунта (драйвер fake): весь тестовый каталог + одно новое приложение."""
    apps = [PurchasedApp(app_store_id=store_id, bundle_id=bundle, title=title, developer=developer,
                         version="1.0")
            for _id, title, bundle, store_id, developer, *_ in CATALOG]
    store_id, bundle, title, developer = EXTRA_PURCHASE
    apps.append(PurchasedApp(app_store_id=store_id, bundle_id=bundle, title=title, developer=developer,
                             version="1.0"))
    return apps


# key, user_id, display_name, storefront, about
DEMO_SELLERS = [
    ("appbank", 9_000_000_001, "AppBank", "RU", "Устанавливаю банки и соцсети с 2023 года."),
    ("istore", 9_000_000_002, "iStore TR", "TR", "Турецкий Apple ID, быстро присылаю коды."),
    ("fast", 9_000_000_003, "FastInstall", "RU", "Отвечаю на коды за пару минут."),
    ("safe", 9_000_000_004, "SafeInstall", "RU", "Отдельный Apple ID только для установок."),
    ("usa", 9_000_000_005, "US Apps", "US", "Американский регион."),
]
DEMO_BUYER_ID = 9_000_000_100

# app_id → [(seller_key, price, completed_demo_sales)]
DEMO_OFFERS: dict[str, list[tuple[str, int, int]]] = {
    "vk": [("appbank", 149, 14), ("istore", 129, 6), ("fast", 199, 2)],
    "vk-video": [("appbank", 149, 4)],
    "tbank": [("appbank", 199, 9), ("safe", 179, 5)],
    "sber": [("appbank", 199, 7), ("safe", 189, 3), ("usa", 219, 1)],
    "alfa": [("appbank", 199, 5), ("fast", 209, 2)],
    "vtb": [("safe", 179, 3)],
    "happ": [("appbank", 99, 3), ("istore", 89, 2), ("usa", 79, 1)],
    "max": [("appbank", 129, 2), ("fast", 119, 1)],
    "vk-music": [("istore", 119, 2)],
}


def seed_catalog(conn: sqlite3.Connection, now: datetime) -> int:
    if conn.execute("SELECT COUNT(*) FROM apps").fetchone()[0]:
        return 0
    for index, (app_id, title, bundle, store_id, developer, category, color, description) in enumerate(CATALOG):
        ts = iso(now + timedelta(milliseconds=index))
        conn.execute(
            "INSERT INTO apps (id, title, bundle_id, app_store_id, developer, category, color, description, min_ios,"
            " created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '15.0', ?, ?)",
            (app_id, title, bundle, store_id, developer, category, color, description, ts, ts),
        )
    log.info("seeded catalog: %d apps", len(CATALOG))
    return len(CATALOG)


def seed_demo(conn: sqlite3.Connection, cipher: Cipher, now: datetime, commission: int, currency: str,
              provider: str) -> bool:
    """Демо-продавцы, их аккаунты Apple ID, приложения на продаже и история продаж. Только MINIAPP_DEV=1."""
    if conn.execute("SELECT COUNT(*) FROM sellers").fetchone()[0]:
        return False
    ts = iso(now - timedelta(days=60))
    conn.execute(
        "INSERT OR IGNORE INTO users (id, first_name, username, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?)",
        (DEMO_BUYER_ID, "Демо-покупатель", "demo_buyer", ts, ts),
    )
    accounts: dict[str, tuple[str, str]] = {}
    for key, user_id, name, storefront, about in DEMO_SELLERS:
        conn.execute(
            "INSERT OR IGNORE INTO users (id, first_name, username, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?)",
            (user_id, name, f"demo_{key}", ts, ts),
        )
        seller_id = f"sel_demo_{key}"
        conn.execute(
            "INSERT INTO sellers (id, user_id, status, display_name, about, contact, submitted_at, approved_at,"
            " updated_at) VALUES (?, ?, 'approved', ?, ?, ?, ?, ?, ?)",
            (seller_id, user_id, name, about, f"@demo_{key}", ts, ts, ts),
        )
        account_id = f"acc_demo_{key}"
        apple_id = f"demo.{key}@icloud.com"
        conn.execute(
            "INSERT INTO apple_accounts (id, seller_id, apple_id_hash, apple_id_masked, credentials_enc, "
            "session_key_enc, name, storefront, login_state, last_sync_at, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ok', ?, ?, ?)",
            (account_id, seller_id, f"demo-{key}", repo.mask_apple_id(apple_id),
             repo.encrypt_credentials(cipher, account_id, apple_id, f"Demo-{key}-2026"),
             cipher.encrypt(f"demo-session-{key}", associated_data=account_id + ":session"),
             name, storefront, ts, ts, ts),
        )
        accounts[key] = (seller_id, account_id)
        for app_id, title, bundle, store_id, developer, *_ in CATALOG:
            conn.execute(
                "INSERT INTO account_apps (id, account_id, app_store_id, bundle_id, title, developer, version, app_id,"
                " present, selling, price, updated_at) VALUES (?, ?, ?, ?, ?, ?, '1.0', ?, 1, 0, NULL, ?)",
                (f"off_demo_{key}_{app_id}".replace("-", "_"), account_id, store_id, bundle, title, developer,
                 app_id, ts),
            )
    storefronts = {key: sf for key, _, _, sf, _ in DEMO_SELLERS}
    counter = 0
    for app_id, offers in DEMO_OFFERS.items():
        for key, price, sales in offers:
            seller_id, account_id = accounts[key]
            offer_id = f"off_demo_{key}_{app_id}".replace("-", "_")
            conn.execute("UPDATE account_apps SET selling = 1, price = ? WHERE id = ?", (price, offer_id))
            for n in range(sales):
                counter += 1
                paid = now - timedelta(days=counter % 7, hours=n % 12, minutes=counter % 60)
                paid_iso = iso(paid)
                conn.execute(
                    "INSERT INTO orders (id, buyer_id, offer_id, account_id, seller_id, app_id, price, currency,"
                    " commission_percent, storefront, device_model, device_ios, status, payment_provider,"
                    " created_at, pay_until, paid_at, access_until, revealed, completed_at, payment_id, updated_at)"
                    " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'iPhone 15', '18.1', 'completed', ?, ?, ?, ?, ?, 1, ?,"
                    " ?, ?)",
                    (f"ord_demo_{counter:04d}", DEMO_BUYER_ID, offer_id, account_id, seller_id, app_id, price,
                     currency, commission, storefronts[key], provider, paid_iso, paid_iso, paid_iso,
                     iso(paid + timedelta(days=1)), paid_iso, f"dev_demo_{counter:04d}", paid_iso),
                )
    # Один возврат, чтобы рейтинги отличались.
    conn.execute("UPDATE orders SET status = 'refunded', dispute_reason = ? WHERE id = 'ord_demo_0016'",
                 ("Пароль не подошёл, продавец не прислал код.",))
    log.info("seeded demo sellers/accounts/orders (%d orders)", counter)
    return True


# seller_key, method, amount, status, days_ago, destination, note, tx_ref
DEMO_PAYOUTS: list[tuple[str, int, str, int, dict[str, str], str | None, str | None]] = [
    ("appbank", 1000, "paid", 5, {"method": "card", "number": "4242424242424242", "holder": "IVAN PETROV"},
     None, "SBP-20261125-0042"),
    ("appbank", 800, "pending", 0, {"method": "sbp", "phone": "+79161234567", "bank_id": "100000000111",
                                    "recipient": "Иван Петров"}, None, None),
    ("fast", 500, "processing", 1, {"method": "crypto", "network": "USDT_TRC20",
                                    "address": "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t"}, None, None),
    ("istore", 600, "rejected", 3, {"method": "crypto", "network": "TON",
                                    "address": "EQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqB2N"},
     "Кошелёк не принимает перевод, укажите другой адрес", None),
]


def seed_payouts(conn: sqlite3.Connection, cipher: Cipher, now: datetime, currency: str) -> int:
    """Демо-заявки на вывод в разных статусах (MINIAPP_DEV=1). Только если заявок ещё нет."""
    from . import payouts, sbp_banks
    from .payout_validation import label_for

    if conn.execute("SELECT COUNT(*) FROM payouts").fetchone()[0]:
        return 0
    if not conn.execute("SELECT 1 FROM sellers WHERE id = 'sel_demo_appbank'").fetchone():
        return 0
    for index, (key, amount, status, days_ago, dest, note, tx_ref) in enumerate(DEMO_PAYOUTS):
        dest = dict(dest)
        if dest["method"] == "sbp":
            dest["bank_name"] = (sbp_banks.get(dest["bank_id"]) or {"name": "Банк"})["name"]
        payout_id = f"pay_demo_{index + 1:02d}"
        created = now - timedelta(days=days_ago, hours=index)
        processed = iso(created + timedelta(hours=2)) if status in ("paid", "rejected") else None
        conn.execute(
            "INSERT INTO payouts (id, seller_id, method, amount, currency, status, details_enc, destination_label,"
            " bank_id, bank_name, network, created_at, updated_at, processed_at, note, tx_ref)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (payout_id, f"sel_demo_{key}", dest["method"], amount, currency, status,
             payouts.encrypt_destination(cipher, payout_id, dest), label_for(dest), dest.get("bank_id"),
             dest.get("bank_name"), dest.get("network"), iso(created), iso(created), processed, note, tx_ref),
        )
    log.info("seeded demo payouts: %d", len(DEMO_PAYOUTS))
    return len(DEMO_PAYOUTS)
