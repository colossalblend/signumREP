# Signum Market — Telegram Mini App · Контракт (ревизия 2)

Единый документ для всех частей: сервер с ботом (`miniapp/server`) и веб-приложение
(`miniapp/web`). Форма данных: `web/src/api/types.ts`.

Основа — страница «Маркет» десктопного Signum (`src/pages/Market.tsx`,
`src/lib/market.ts`): продавцы выставляют установку приложений со своего
Apple ID за свою цену.

## Сценарий покупателя

```
Каталог: лента продавцов сверху, приложения ниже
  → нажал на приложение → выбор продавца (как в десктопном Маркете)
  → выбор своего iPhone (модель + версия iOS; запоминается, проверяется min_ios)
  → блок оплаты: сумма, продавец, iPhone, кнопка «Оплатить»
  → оплата во внешнем окне (ЮKassa) → возврат в бота: https://t.me/<bot>?start=<order_id>
  → бот проверяет заказ и пишет «Оплата прошла. Продолжите установку» + кнопка «Продолжить»
    (web_app-кнопка на <MINIAPP_PUBLIC_URL>#/orders/<order_id>)
  → если мини-апп не закрывали, он сам опрашивает статус и переходит к экрану заказа
  → экран заказа: кнопка «Установить» (App Store), ниже блок «Данные для входа»
    (логин, пароль) и кнопка «Получить код»
  → «Всё установилось» / «Есть проблема»
```

Оплата с Telegram Stars поддерживается как второй вариант (`MINIAPP_PAYMENTS=stars`): тогда
`payment_kind = "stars_invoice"`, открывается `openInvoice`, после оплаты бот тоже присылает
сообщение «Продолжить установку». Основной вариант — `MINIAPP_PAYMENTS=yookassa` (валюта RUB).

## Занятость аккаунта (обязательное правило)

Один аккаунт Apple ID обслуживает **одного** покупателя за раз. Пока по аккаунту есть заказ в
статусе `pending_payment`, `paid`, `delivered` или `disputed`, аккаунт `busy` и **все** его
приложения скрыты из каталога, из карточек и из ленты продавцов. После `completed`,
`refunded` или `expired` аккаунт снова `active` и появляется. Создание заказа атомарно
проверяет и занимает аккаунт (транзакция); вторая попытка на тот же аккаунт → `409 account_busy`.
`pending_payment` живёт 15 минут (`pay_until`), потом `expired` и аккаунт освобождается.
Доступ к данным после оплаты — 24 часа (`access_until`); по их истечении заказ без спора
становится `completed` автоматически.

## Роли

| Роль | Кто | Что доступно |
|---|---|---|
| `buyer` | любой пользователь Telegram | каталог, покупки, свои заказы |
| `seller` | подал заявку, админ одобрил | свои аккаунты Apple ID, приложения на продажу, свои продажи, ответы на коды |
| `admin` | `telegram_id` в `MINIAPP_ADMIN_IDS` | всё: продавцы, аккаунты, каталог, заказы, споры, возвраты, пользователи, журнал |

Роли проверяет **только сервер**. Клиент лишь прячет недоступные разделы.

## Кабинет продавца: аккаунты Apple ID через ipatool

1. «Добавить аккаунт» → Apple ID + пароль → сервер запускает вход ipatool
   (`auth login`, отдельный HOME/keychain-каталог на каждый аккаунт, как в `bot/signum_bot/ipatool.py`).
2. Если Apple просит код → статус `needs_code`, продавец вводит 6 цифр → вход завершён → `active`.
3. Сервер получает данные аккаунта (регион, имя) и список покупок (история покупок —
   см. как это сделано в боте: `bot/signum_bot/ipatool.py`, `apple_web.py`, `apple_screens.py`).
   Кнопка «Обновить» повторяет синхронизацию.
4. Продавец отмечает, какие приложения из покупок продаёт, и ставит цену каждому.
   Приложение, которого ещё нет в каталоге площадки, добавляется в каталог автоматически
   (скрытым до проверки админом, если `MINIAPP_AUTO_PUBLISH=0`).
5. Можно сменить пароль (повторный вход), выключить или удалить аккаунт. Занятый аккаунт
   удалить/выключить нельзя (`409 account_busy`).

Драйвер ipatool подключаемый: `real` (бинарник из `MINIAPP_IPATOOL_BIN`) и `fake` (для
`MINIAPP_DEV=1` и тестов: код всегда `123456`, покупки — тестовый каталог).

## Транспорт и аутентификация

* Префикс `/api/v1`, JSON, UTF-8.
* Каждый запрос: `Authorization: tma <window.Telegram.WebApp.initData>`.
* initData: HMAC-SHA256 (secret = HMAC_SHA256(key="WebAppData", msg=BOT_TOKEN)), сортировка полей,
  `hmac.compare_digest`, `auth_date` не старше `MINIAPP_INITDATA_TTL` (3600 с), не из будущего > 60 с.
* Изменяющие запросы несут `X-Idempotency-Key: <uuid4>` — сервер хранит 24 ч и на повтор
  отдаёт тот же ответ.
* Ошибки: `{"error": {"code": "...", "message": "Короткий понятный текст"}}`
  (`400`, `401`, `403`, `404`, `409`, `422`, `429` + `Retry-After`, `500`).
* Суммы — целые в валюте площадки (`Me.currency`), поле `price`.
* Время — ISO-8601 UTC.

### Статусы заказа

```
pending_payment ─(оплата)→ paid ─(показал данные)→ delivered ─(подтвердил / 24 ч)→ completed
      │                      │                          │
      └─(15 мин)→ expired    └──────────(спор)──────────┴→ disputed ─(админ)→ refunded | completed
```

## Эндпоинты

### Общие
| Метод | Путь | Ответ |
|---|---|---|
| GET | `/me` | `Me` |
| PUT | `/me/device` | тело `BuyerDevice` → `Me` |
| GET | `/devices` | `DeviceCatalog` |
| GET | `/catalog?query=&category=&seller=&sort=popular\|price_asc\|price_desc\|rating` | `CatalogResponse` |
| GET | `/apps/{app_id}` | `AppDetail` |

### Покупатель
| Метод | Путь | Тело | Ответ |
|---|---|---|---|
| POST | `/orders` | `CreateOrderRequest` | `CreateOrderResponse` |
| GET | `/orders` | — | `{items: Order[]}` |
| GET | `/orders/{id}` | — | `Order` (клиент опрашивает каждые 3 с, пока `pending_payment`) |
| POST | `/orders/{id}/pay` | — | `CreateOrderResponse` (новая ссылка, если старая потерялась; только `pending_payment`) |
| POST | `/orders/{id}/cancel` | — | `Order` (только `pending_payment` → `expired`, аккаунт освобождается) |
| POST | `/orders/{id}/reveal` | — | `Credentials` (только `paid`/`delivered` и до `access_until`) |
| POST | `/orders/{id}/2fa` | — | `TwoFaRequest` (не чаще 1 раза в 60 с, не больше 5 на заказ) |
| GET | `/orders/{id}/2fa` | — | `TwoFaRequest \| null` (код виден 5 минут) |
| POST | `/orders/{id}/confirm` | — | `Order` (→ `completed`) |
| POST | `/orders/{id}/dispute` | `{reason}` (10–500 символов) | `Order` (→ `disputed`) |

### Продавец
| Метод | Путь | Тело | Ответ |
|---|---|---|---|
| POST | `/seller/apply` | `{display_name, about, contact}` | `SellerApplication` |
| GET | `/seller/application` | — | `SellerApplication \| null` |
| GET | `/seller/dashboard` | — | `SellerDashboard` |
| GET | `/seller/accounts` | — | `{items: AppleAccount[]}` |
| POST | `/seller/accounts` | `AccountLoginRequest` | `AccountLoginResponse` |
| POST | `/seller/accounts/{id}/code` | `{code}` (6 цифр) | `AppleAccount` |
| POST | `/seller/accounts/{id}/password` | `{password}` | `AccountLoginResponse` (повторный вход) |
| POST | `/seller/accounts/{id}/sync` | — | `AppleAccount` (обновить покупки через ipatool) |
| PATCH | `/seller/accounts/{id}` | `{enabled: boolean}` | `AppleAccount` |
| DELETE | `/seller/accounts/{id}` | — | `{ok: true}` |
| GET | `/seller/accounts/{id}/apps` | — | `{items: AccountApp[]}` |
| PUT | `/seller/accounts/{id}/apps/{app_store_id}` | `AccountAppUpdate` | `AccountApp` |
| GET | `/seller/orders` | — | `{items: SellerOrder[]}` |
| GET | `/seller/2fa` | — | `{items: TwoFaRequest[]}` (ожидающие) |
| POST | `/seller/2fa/{request_id}` | `{code}` (6 цифр) | `TwoFaRequest` |

Пароль Apple ID **никогда** не возвращается продавцу — только `apple_id_masked`.

### Админ
| Метод | Путь | Тело | Ответ |
|---|---|---|---|
| GET | `/admin/stats` | — | `AdminStats` |
| GET | `/admin/sellers?status=` | — | `{items: AdminSeller[]}` |
| POST | `/admin/sellers/{id}/{approve\|reject\|suspend\|restore}` | `{note?}` | `AdminSeller` |
| GET | `/admin/sellers/{id}/accounts` | — | `{items: AppleAccount[]}` |
| GET | `/admin/apps` | — | `{items: CatalogApp[]}` |
| POST | `/admin/apps` | `{title, bundle_id, app_store_id, developer, category, color, icon_url?}` | `CatalogApp` |
| PATCH | `/admin/apps/{id}` | любые поля + `hidden` | `CatalogApp` |
| GET | `/admin/orders?status=` | — | `{items: AdminOrder[]}` |
| POST | `/admin/orders/{id}/refund` | `{note}` | `AdminOrder` |
| POST | `/admin/orders/{id}/resolve` | `{note}` | `AdminOrder` |
| GET | `/admin/users?query=` | — | `{items: AdminUser[]}` |
| POST | `/admin/users/{id}/{ban\|unban}` | `{note?}` | `AdminUser` |
| GET | `/admin/audit?limit=100` | — | `{items: AuditEntry[]}` |

### Вывод средств (продавец → админ)

Продавец выводит доступный баланс на **карту**, по **СБП** (телефон + банк из справочника —
**выбор банка обязателен**) или в **крипту** (USDT TRC-20, USDT TON, TON, BTC).

| Метод | Путь | Тело | Ответ |
|---|---|---|---|
| GET | `/seller/payouts/options` | — | `PayoutOptions` |
| GET | `/seller/payouts` | — | `{items: PayoutRequest[]}` |
| POST | `/seller/payouts` | `CreatePayoutRequest` | `PayoutRequest` |
| POST | `/seller/payouts/{id}/cancel` | — | `PayoutRequest` (только `pending`) |
| DELETE | `/seller/payouts/saved/{id}` | — | `{ok: true}` |
| GET | `/admin/payouts?status=` | — | `{items: AdminPayout[]}` |
| POST | `/admin/payouts/{id}/details` | — | `PayoutDetails` (полные реквизиты, `no-store`, запись в журнал) |
| POST | `/admin/payouts/{id}/take` | — | `AdminPayout` (`pending → processing`) |
| POST | `/admin/payouts/{id}/paid` | `{tx_ref?, note?}` | `AdminPayout` (`→ paid`) |
| POST | `/admin/payouts/{id}/reject` | `{note}` (3–300) | `AdminPayout` (`→ rejected`, деньги возвращаются в доступный баланс) |

Правила:
* `available = (завершённые продажи − комиссия) − выплачено − зарезервировано заявками pending/processing`.
  Создание заявки атомарно (транзакция `BEGIN IMMEDIATE`) проверяет `amount ≤ available` и резервирует
  сумму; две параллельные заявки не могут потратить одни и те же деньги (`409 insufficient_balance`).
* `amount` — целое, `min_amount ≤ amount ≤ available` (`MINIAPP_PAYOUT_MIN`, по умолчанию 500),
  не больше `max_pending` (по умолчанию 3) ожидающих заявок на продавца.
* Остановленный продавец и заблокированный пользователь заявки создавать не могут.
* Карта: 16–19 цифр, проверка Луна; пробелы/дефисы допускаются на входе. Владелец — необязательно, до 60 символов.
* СБП: телефон РФ → нормализуется в `+7XXXXXXXXXX`; `bank_id` обязан быть из справочника
  `server/signum_market/sbp_banks.json` (участники СБП по справочнику НСПК); получатель (ФИО) 2–80 символов.
* Крипта: адрес проверяется по сети с контрольной суммой — TRC-20: base58check, начинается с `T`, 34 символа;
  TON / USDT TON: user-friendly адрес 48 символов base64url с CRC16 (или raw `0:<64 hex>`), `memo` до 120 символов;
  BTC: bech32/bech32m `bc1…` или base58check `1…`/`3…`.
* Реквизиты шифруются AES-GCM (AAD = id заявки / id сохранённых реквизитов). Продавцу и в списках админа —
  только маска. Полные — только `POST /admin/payouts/{id}/details`, каждое открытие в журнал.
  В журнал, логи и сообщения бота реквизиты не попадают.
* Бот: админам — «Новая заявка на вывод: <сумма>, <метод>» с кнопкой в админку `#/admin/payouts`;
  продавцу — «Выплата отправлена» / «Заявка на вывод отклонена: <причина>».
* Справочник банков обновляется скриптом `server/tools/update_sbp_banks.py`.

### Бот и платежи
| Метод | Путь | Назначение |
|---|---|---|
| POST | `/tg/webhook` | апдейты бота; заголовок `X-Telegram-Bot-Api-Secret-Token` обязателен |
| POST | `/pay/yookassa/webhook` | уведомление ЮKassa; **не доверяем телу** — по `payment.id` сервер сам запрашивает платёж у API ЮKassa (Basic auth shopId:secretKey), сверяет `status=succeeded`, сумму, валюту, `metadata.order_id`; плюс белый список IP ЮKassa |
| POST | `/dev/orders/{id}/mark-paid` | **только** при `MINIAPP_DEV=1`, иначе `404` |

Бот (обработка в `miniapp/server`, вебхук):
* `/start` без параметра — приветствие и кнопка «Открыть Маркет» (web_app).
* `/start <order_id>` — возврат после оплаты. Бот проверяет: заказ существует и **принадлежит
  этому пользователю** (иначе нейтральное «Заказ не найден»). Если оплата ещё не подтверждена
  вебхуком — сервер сам спрашивает статус у ЮKassa. Оплачен → «Оплата прошла. Продолжите
  установку» + web_app-кнопка «Продолжить» на `#/orders/<id>`. Не оплачен → «Оплата ещё не
  пришла» + кнопки «Открыть заказ» и «Проверить ещё раз» (callback).
* Stars: `pre_checkout_query` (сверка заказа и суммы), `successful_payment` (идемпотентно по
  `telegram_payment_charge_id`) → то же сообщение «Продолжить установку».
* Уведомления о **каждой смене статуса** заказа, вывода и заявки продавца идут через
  `server/signum_market/notifications.py` продавцу, админам (кроме того, кто сделал действие) и,
  где нужно, покупателю. Подробность для админов — `MINIAPP_ADMIN_NOTIFY`
  (`important` по умолчанию / `all` / `off`). Каждое событие отправляется один раз (повторы
  уведомлений об оплате, фоновых задач и запросов не дублируют сообщения). Полная таблица —
  в `server/README.md`.
  Без логинов, паролей и кодов в сообщениях.
* Параметр start проверяется регуляркой `^[A-Za-z0-9_-]{1,64}$`.

## Безопасность — обязательный минимум

1. initData проверяется на каждом запросе; `user.id` берётся только из подписанных данных.
2. Проверка ролей и **владения**: чужие id → `404`.
3. Пароли Apple ID шифруются AES-256-GCM, ключ `MINIAPP_DATA_KEY` (32 байта base64),
   `associated_data = account_id`. Каталоги сессий ipatool — права 0700, вне веб-корня.
   Пароли, коды и сессии никогда не попадают в логи, журнал и сообщения бота.
4. Раскрытие данных: только оплаченному заказу и до `access_until`; каждое раскрытие в журнал;
   `Cache-Control: no-store`.
5. Коды 2FA: ровно 6 цифр, видны 5 минут, затем стираются из БД.
6. Ограничение частоты по пользователю и IP; жёсткие лимиты на `/orders`, `/reveal`, `/2fa`,
   `/seller/accounts*` (вход в Apple ID — не больше 5 попыток в час на продавца).
7. Валидация всех входных данных; SQL только параметризованный.
8. Заголовки: CSP (`default-src 'self'; script-src 'self' https://telegram.org; frame-ancestors https://web.telegram.org https://*.telegram.org`),
   `nosniff`, `Referrer-Policy: no-referrer`, HSTS, `Permissions-Policy`. CORS — только origin мини-аппа.
9. Платежи: сумма и валюта сверяются на сервере; повторные уведомления идемпотентны; редирект
   в бота **не** является подтверждением оплаты.
10. Заблокированный пользователь получает `403 banned` на всё, кроме `/me`.
11. Клиент: никакого `dangerouslySetInnerHTML`; внешние ссылки только через
    `openLink` по белому списку (`apps.apple.com`, `yoomoney.ru`, `*.yookassa.ru`, `t.me`);
    пароль скрыт до нажатия и автоматически скрывается через 60 с.

## Тексты в мини-аппе

Коротко, по-человечески, как в хорошем магазине. **Никаких** технических слов
(initData, FairPlay, bundle id, ipatool, webhook, API, токен) и «ИИ-текстов»
(«Мы рады…», «Ваше путешествие…», «Откройте для себя…», восклицания, канцелярит).
Примеры тона: «Выберите продавца», «Оплатить 149 ₽», «Войдите в App Store с этими данными»,
«Код придёт сюда», «Аккаунт сейчас занят — освободится после заказа».

## Дизайн-бриф

* Не «ИИ-дизайн»: никаких фиолетово-синих градиентов по умолчанию, эмодзи-иконок, «glow»-кнопок.
* Палитра «сочный фрукт» на тёплой тёмной основе:
  `--ink #140E12`, `--ink-2 #1E161B`, `--cream #FFF3E6`, `--tangerine #FF6A2B` (главный акцент),
  `--grapefruit #FF3F6C`, `--lime #C4F03A` (успех), `--sun #FFC83D` (рейтинг), `--plum #6E2A5A`.
  Светлая тема: фон `#FFF4EA`, текст `#1E1418`. Тема — из `Telegram.WebApp.colorScheme`.
* Шрифты (`@fontsource`): заголовки **Unbounded**, текст **Manrope**, цифры tabular-nums.
* Liquid Glass: blur + saturate + блик + кромка; SVG-преломление `feDisplacementMap` только в
  Chromium (Android/десктоп Telegram), иначе блюр. Под стеклом — плывущие «сочные» пятна.
* Анимации `motion`: spring, layout, переход «карточка → экран приложения», лесенка, нажатие =
  scale 0.97 + haptic. `prefers-reduced-motion` уважается.
* Нижний плавающий стеклянный таб-бар; `BackButton` Telegram; своя стеклянная главная кнопка.
