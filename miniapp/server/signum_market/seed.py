"""Начальные данные: каталог (из src/lib/market.ts) и демо-продавцы для MINIAPP_DEV=1."""

from __future__ import annotations

import logging
import sqlite3
from datetime import datetime, timedelta

from . import repo
from .crypto import Cipher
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

# key, user_id, display_name, storefront, about
DEMO_SELLERS = [
    ("appbank", 9_000_000_001, "AppBank", "RU", "Устанавливаю банковские и соцсети с 2023 года."),
    ("istore", 9_000_000_002, "iStore TR", "TR", "Турецкий Apple ID, быстро отвечаю на 2FA."),
    ("fast", 9_000_000_003, "FastInstall", "RU", "Отвечаю на коды за пару минут."),
    ("safe", 9_000_000_004, "SafeInstall", "RU", "Отдельный Apple ID только для установок."),
    ("usa", 9_000_000_005, "US Apps", "US", "Американский регион."),
]
DEMO_BUYER_ID = 9_000_000_100

# app_id → [(seller_key, price_stars, completed_demo_sales)]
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


def seed_demo(conn: sqlite3.Connection, cipher: Cipher, now: datetime, commission: int) -> bool:
    """Демо-продавцы, предложения и история продаж. Только для MINIAPP_DEV=1."""
    if conn.execute("SELECT COUNT(*) FROM sellers").fetchone()[0]:
        return False
    ts = iso(now - timedelta(days=60))
    conn.execute(
        "INSERT OR IGNORE INTO users (id, first_name, username, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?)",
        (DEMO_BUYER_ID, "Демо-покупатель", "demo_buyer", ts, ts),
    )
    seller_ids: dict[str, str] = {}
    for key, user_id, name, _storefront, about in DEMO_SELLERS:
        conn.execute(
            "INSERT OR IGNORE INTO users (id, first_name, username, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?)",
            (user_id, name, f"demo_{key}", ts, ts),
        )
        seller_id = f"sel_demo_{key}"
        seller_ids[key] = seller_id
        conn.execute(
            "INSERT INTO sellers (id, user_id, status, display_name, about, contact, submitted_at, approved_at,"
            " updated_at) VALUES (?, ?, 'approved', ?, ?, ?, ?, ?, ?)",
            (seller_id, user_id, name, about, f"@demo_{key}", ts, ts, ts),
        )
    storefronts = {key: sf for key, _, _, sf, _ in DEMO_SELLERS}
    counter = 0
    for app_id, offers in DEMO_OFFERS.items():
        for key, price, sales in offers:
            offer_id = f"off_demo_{app_id}_{key}".replace("-", "_")
            blob = repo.encrypt_credentials(cipher, offer_id, f"demo.{key}@icloud.com", f"Demo-{key}-2026")
            conn.execute(
                "INSERT INTO offers (id, seller_id, app_id, price_stars, storefront, credentials_enc, apple_id_masked,"
                " slots, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)",
                (offer_id, seller_ids[key], app_id, price, storefronts[key], blob,
                 repo.mask_apple_id(f"demo.{key}@icloud.com"), sales + 50, ts, ts),
            )
            for n in range(sales):
                counter += 1
                paid = now - timedelta(days=counter % 7, hours=n % 12, minutes=counter % 60)
                paid_iso = iso(paid)
                conn.execute(
                    "INSERT INTO orders (id, buyer_id, offer_id, seller_id, app_id, price_stars, commission_percent,"
                    " storefront, status, created_at, expires_at, paid_at, access_until, revealed, completed_at,"
                    " telegram_payment_charge_id, updated_at)"
                    " VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?, ?, ?, 1, ?, ?, ?)",
                    (f"ord_demo_{counter:04d}", DEMO_BUYER_ID, offer_id, seller_ids[key], app_id, price, commission,
                     storefronts[key], paid_iso, paid_iso, paid_iso, iso(paid + timedelta(days=1)), paid_iso,
                     f"dev_demo_{counter:04d}", paid_iso),
                )
    # Один спор, чтобы рейтинги отличались и в админке было что разобрать.
    conn.execute("UPDATE orders SET status = 'disputed', dispute_reason = ? WHERE id = 'ord_demo_0016'",
                 ("Пароль не подошёл, продавец не ответил на код.",))
    log.info("seeded demo sellers/offers/orders (%d orders)", counter)
    return True
