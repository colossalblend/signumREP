# Signum Market — Telegram Mini App · Контракт

Единый документ для всех частей: сервер (`miniapp/server`), веб-приложение
(`miniapp/web`). Меняется только осознанно и одновременно с обеих сторон.

Основа — страница «Маркет» десктопного Signum (`src/pages/Market.tsx`,
`src/lib/market.ts`): продавцы выставляют установку приложений со своего
Apple ID за свою цену. В Telegram нет USB, поэтому сценарий такой:

```
Каталог → Приложение → Продавец → Оплата (Telegram Stars)
       → Данные Apple ID (раскрытие по кнопке) → Код 2FA (запрос продавцу)
       → «Установить» (открывает App Store) → «Готово» / «Проблема»
```

## Роли

| Роль | Кто | Что доступно |
|---|---|---|
| `buyer` | любой пользователь Telegram | каталог, покупки, свои заказы |
| `seller` | подал заявку, админ одобрил | свои предложения, свои продажи, ответы на 2FA, баланс |
| `admin` | `telegram_id` в `MINIAPP_ADMIN_IDS` | всё: продавцы, каталог, заказы, споры, возвраты, пользователи, журнал |

Роли проверяет **только сервер**. Клиент лишь прячет недоступные разделы.

## Транспорт и аутентификация

* Префикс `/api/v1`, JSON, UTF-8.
* Каждый запрос: `Authorization: tma <window.Telegram.WebApp.initData>`.
* Сервер проверяет initData: HMAC-SHA256 (secret = HMAC_SHA256(key="WebAppData", msg=BOT_TOKEN)),
  сортировка полей, `hmac.compare_digest`, `auth_date` не старше `MINIAPP_INITDATA_TTL` (по умолчанию 3600 с),
  не из будущего более чем на 60 с. Неверно → `401`.
* Изменяющие запросы (POST/PATCH/DELETE) дополнительно несут `X-Idempotency-Key: <uuid4>` — сервер
  хранит ключ 24 ч и на повтор отдаёт тот же ответ (заказы, ответы на 2FA, возвраты).
* Ошибки: `{"error": {"code": "string_code", "message": "Текст для человека"}}` и HTTP-статус
  (`400 bad_request`, `401 unauthorized`, `403 forbidden`, `404 not_found`, `409 conflict`,
  `422 validation`, `429 rate_limited` + `Retry-After`, `500 internal`).
* Деньги — целые Telegram Stars (`XTR`), поле `price_stars`.
* Время — ISO-8601 UTC строки.

## Модели (см. `web/src/api/types.ts` — источник истины для полей)

`User`, `Me`, `CatalogApp`, `AppDetail`, `Offer`, `SellerPublic`, `Order`, `OrderStatus`,
`Credentials`, `TwoFaRequest`, `SellerDashboard`, `SellerOffer`, `SellerOrder`,
`SellerApplication`, `AdminStats`, `AdminSeller`, `AdminOrder`, `AdminUser`, `AuditEntry`.

### Статусы заказа

```
pending_payment ─(оплата)→ paid ─(раскрыл данные)→ delivered ─(подтвердил)→ completed
      │                      │                          │
      └─(30 мин)→ expired    └──────────(спор)──────────┴→ disputed ─(админ)→ refunded | completed
```

## Эндпоинты

### Общие
| Метод | Путь | Ответ |
|---|---|---|
| GET | `/me` | `Me` |
| GET | `/catalog?query=&category=&sort=popular\|price_asc\|price_desc\|rating` | `{items: CatalogApp[], categories: {id,label,count}[]}` |
| GET | `/apps/{app_id}` | `AppDetail` |

### Покупатель
| Метод | Путь | Тело | Ответ |
|---|---|---|---|
| POST | `/orders` | `{offer_id}` | `{order: Order, invoice_link: string}` |
| GET | `/orders` | — | `{items: Order[]}` |
| GET | `/orders/{id}` | — | `Order` |
| POST | `/orders/{id}/reveal` | — | `Credentials` (только `paid`/`delivered`, окно доступа `access_until`) |
| POST | `/orders/{id}/2fa` | — | `TwoFaRequest` (не чаще 1 раза в 60 с, не больше 5 на заказ) |
| GET | `/orders/{id}/2fa` | — | `TwoFaRequest \| null` (код виден покупателю 5 минут) |
| POST | `/orders/{id}/confirm` | — | `Order` (→ `completed`) |
| POST | `/orders/{id}/dispute` | `{reason}` (10–500 символов) | `Order` (→ `disputed`) |

### Продавец
| Метод | Путь | Тело | Ответ |
|---|---|---|---|
| POST | `/seller/apply` | `{display_name, about, contact}` | `SellerApplication` |
| GET | `/seller/dashboard` | — | `SellerDashboard` |
| GET | `/seller/offers` | — | `{items: SellerOffer[]}` |
| POST | `/seller/offers` | `{app_id, price_stars, storefront, apple_id, apple_password, slots}` | `SellerOffer` |
| PATCH | `/seller/offers/{id}` | любые из `{price_stars, slots, active, apple_id, apple_password}` | `SellerOffer` |
| DELETE | `/seller/offers/{id}` | — | `{ok: true}` |
| GET | `/seller/orders` | — | `{items: SellerOrder[]}` |
| GET | `/seller/2fa` | — | `{items: TwoFaRequest[]}` (ожидающие) |
| POST | `/seller/2fa/{request_id}` | `{code}` (ровно 6 цифр) | `TwoFaRequest` |

Пароль Apple ID продавца **никогда** не возвращается продавцу обратно — только
`apple_id_masked` (`ma***@icloud.com`).

### Админ
| Метод | Путь | Тело | Ответ |
|---|---|---|---|
| GET | `/admin/stats` | — | `AdminStats` |
| GET | `/admin/sellers?status=pending\|approved\|suspended\|rejected` | — | `{items: AdminSeller[]}` |
| POST | `/admin/sellers/{id}/{approve\|reject\|suspend\|restore}` | `{note?}` | `AdminSeller` |
| GET | `/admin/apps` | — | `{items: CatalogApp[]}` |
| POST | `/admin/apps` | `{title, bundle_id, app_store_id, developer, category, color, icon_url?}` | `CatalogApp` |
| PATCH | `/admin/apps/{id}` | любые поля + `hidden` | `CatalogApp` |
| GET | `/admin/orders?status=` | — | `{items: AdminOrder[]}` |
| POST | `/admin/orders/{id}/refund` | `{note}` | `AdminOrder` |
| POST | `/admin/orders/{id}/resolve` | `{note}` | `AdminOrder` (спор закрыт в пользу продавца) |
| GET | `/admin/users?query=` | — | `{items: AdminUser[]}` |
| POST | `/admin/users/{id}/{ban\|unban}` | `{note?}` | `AdminUser` |
| GET | `/admin/audit?limit=100` | — | `{items: AuditEntry[]}` |

### Telegram
| Метод | Путь | Назначение |
|---|---|---|
| POST | `/tg/webhook` | апдейты бота; заголовок `X-Telegram-Bot-Api-Secret-Token` обязателен; `pre_checkout_query` (проверка заказа и суммы) и `successful_payment` (→ `paid`, сохранить `telegram_payment_charge_id` для возврата) |
| POST | `/dev/orders/{id}/mark-paid` | **только** при `MINIAPP_DEV=1`, иначе `404` |

## Безопасность — обязательный минимум

1. initData проверяется на каждом запросе (см. выше); `user.id` берётся только из подписанных данных.
2. Авторизация по ролям и **по владению**: покупатель видит только свои заказы, продавец — только свои
   предложения/продажи/запросы 2FA. Чужой id → `404` (не `403`, чтобы не раскрывать существование).
3. Данные Apple ID шифруются AES-256-GCM (`cryptography`), ключ `MINIAPP_DATA_KEY` (32 байта base64) из
   окружения, `associated_data = offer_id`. В логах и журнале — никогда.
4. Раскрытие данных: только оплаченному заказу, только в окне `access_until` (24 ч после оплаты),
   каждое раскрытие пишется в журнал; ответ с `Cache-Control: no-store`.
5. Коды 2FA: ровно 6 цифр, TTL 5 минут, после истечения стираются из БД.
6. Ограничение частоты: на пользователя и IP (скользящее окно), отдельные жёсткие лимиты на
   `/orders`, `/reveal`, `/2fa`, `/seller/offers`.
7. Валидация всех входных данных с явными длинами и форматами; SQL только параметризованный.
8. Заголовки: строгий CSP (`default-src 'self'; script-src 'self' https://telegram.org; frame-ancestors https://web.telegram.org https://*.telegram.org`),
   `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Strict-Transport-Security`,
   `Permissions-Policy`. CORS — только origin мини-аппа.
9. Платежи: сумма и валюта сверяются в `pre_checkout_query` и `successful_payment`; повторный
   `successful_payment` идемпотентен (уникальный `telegram_payment_charge_id`).
10. Заблокированный пользователь получает `403 banned` на всё, кроме `/me`.
11. Клиент: никакого `dangerouslySetInnerHTML`, ссылки наружу только через `Telegram.WebApp.openLink`
    по белому списку (`apps.apple.com`), пароль скрыт до нажатия, автоскрытие через 60 с,
    копирование через Clipboard API с очисткой буфера не требуется (нет API) — показываем подсказку.

## Дизайн-бриф (одинаков для всех экранов)

* Не «ИИ-дизайн»: никаких фиолетово-синих градиентов по умолчанию, эмодзи-иконок, «glow»-кнопок,
  карточек-одинаковых-плиток с тенью. Свой характер.
* Палитра «сочный фрукт» на тёплой тёмной основе:
  `--ink #140E12` (фон), `--ink-2 #1E161B`, `--cream #FFF3E6` (текст),
  `--tangerine #FF6A2B` (главный акцент), `--grapefruit #FF3F6C`, `--lime #C4F03A` (успех),
  `--sun #FFC83D` (рейтинг/внимание), `--plum #6E2A5A` (глубина).
  Светлая тема: фон `#FFF4EA`, текст `#1E1418`, те же акценты чуть темнее.
  Тема берётся из `Telegram.WebApp.colorScheme`.
* Шрифты (самостоятельный хостинг через `@fontsource`): заголовки — **Unbounded** (600/800),
  текст — **Manrope** (400/600/700). Цифры — `font-variant-numeric: tabular-nums`.
* Liquid Glass: слой `backdrop-filter: blur() saturate()` + блик сверху (inset-градиент) + тонкая кромка
  (градиентная рамка через mask) + SVG-преломление `feDisplacementMap` **только** в Chromium (определяется
  в рантайме), иначе — блюр. Под стеклом всегда есть что преломлять: медленно плывущие «сочные» пятна фона.
* Анимации: `motion` (spring, layout, shared-element «карточка → экран приложения»), появление «лесенкой»,
  нажатие = scale 0.97 + `HapticFeedback`. Всё уважает `prefers-reduced-motion`.
* Навигация: нижний «плавающий» таб-бар из стекла; для админа и продавца — свои разделы.
  Кнопка «Назад» — `Telegram.WebApp.BackButton`; главная кнопка действия — собственная стеклянная
  (MainButton Telegram не используем, чтобы держать стиль), но с haptic.
* Цифры в Stars показываются со знаком ★ из своей SVG-иконки, не эмодзи.
