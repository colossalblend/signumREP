# Signum Market — сервер Telegram Mini App

Бэкенд маркетплейса установок iOS-приложений с Apple ID продавцов за Telegram Stars.
API и формы данных — в [`../CONTRACT.md`](../CONTRACT.md) и [`../web/src/api/types.ts`](../web/src/api/types.ts).

Стек: Python 3.13, aiohttp 3.12 (сервер и клиент Bot API), SQLite (WAL, внешние ключи),
`cryptography` (AES-256-GCM), pydantic v2. Один процесс, одна база.

## Быстрый старт (разработка)

```bash
cd miniapp/server
python3.13 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt

# Тесты
.venv/bin/python -m pytest -q

# Локальный сервер с демо-данными, без токена бота
MINIAPP_DEV=1 MINIAPP_ADMIN_IDS=111 .venv/bin/python -m signum_market
# → http://127.0.0.1:8080 (web из ../web/dist, API под /api/v1)

# Подписанный initData для curl (в dev без BOT_TOKEN подписывается dev-токеном)
INIT=$(.venv/bin/python tools/make_initdata.py --id 111 --username admin)
curl -H "Authorization: tma $INIT" http://127.0.0.1:8080/api/v1/me
curl -H "Authorization: tma $INIT" "http://127.0.0.1:8080/api/v1/catalog?sort=price_asc"
```

В режиме `MINIAPP_DEV=1`:

* без `BOT_TOKEN` initData проверяется dev-токеном (`tools/make_initdata.py` использует его по умолчанию),
  а Telegram API работает как заглушка: `createInvoiceLink` возвращает `dev://invoice/<order_id>`,
  сообщения и возвраты только пишутся в лог;
* доступен `POST /api/v1/dev/orders/{id}/mark-paid` — «оплатить» свой заказ (в проде маршрута нет → `404`);
* при пустой базе создаются демо-продавцы (AppBank, iStore TR, FastInstall, SafeInstall, US Apps),
  их предложения и история продаж (`MINIAPP_SEED_DEMO=0` — отключить);
* без `MINIAPP_DATA_KEY` используется фиксированный небезопасный ключ (в лог пишется предупреждение).

Каталог (ВКонтакте, VK Видео, Т-Банк, СберБанк Онлайн, Альфа-Банк, ВТБ Онлайн, Happ, MAX, VK Музыка —
из `src/lib/market.ts`) заполняется при первом запуске всегда, в том числе в проде.

## Переменные окружения

| Переменная | По умолчанию | Описание |
|---|---|---|
| `BOT_TOKEN` | — | Токен бота. Обязателен, если не `MINIAPP_DEV=1`. |
| `MINIAPP_ADMIN_IDS` | пусто | Telegram id администраторов через запятую. |
| `MINIAPP_DATA_KEY` | — | Ключ AES-256-GCM: 32 байта в base64. Обязателен в проде. **Потеря ключа = потеря всех данных Apple ID.** |
| `MINIAPP_DB_PATH` | `miniapp/server/data/market.db` | Файл SQLite. |
| `MINIAPP_INITDATA_TTL` | `3600` | Максимальный возраст `auth_date` в initData, секунд. |
| `MINIAPP_WEBHOOK_SECRET` | пусто | Секрет вебхука (`A-Z a-z 0-9 _ -`). Пусто → вебхук всегда `401`. |
| `MINIAPP_PUBLIC_URL` | пусто | https-адрес мини-приложения; нужен для кнопок `web_app` в сообщениях бота. |
| `MINIAPP_COMMISSION_PERCENT` | `10` | Комиссия площадки (0–100). Фиксируется в заказе при создании. |
| `MINIAPP_DEV` | `0` | Режим разработки (см. выше). В проде — только `0`. |
| `MINIAPP_SEED_DEMO` | `1` | При `MINIAPP_DEV=1`: создавать демо-продавцов. |
| `MINIAPP_ALLOWED_ORIGIN` | пусто | Единственный origin, которому разрешён CORS. Если web и API на одном домене — не нужен. |
| `MINIAPP_STATIC_DIR` | `../web/dist` | Каталог собранного web-приложения (SPA: неизвестные пути → `index.html`). |
| `MINIAPP_HOST` / `MINIAPP_PORT` | `127.0.0.1` / `8080` | Адрес сервера (Vite dev-прокси web смотрит на `127.0.0.1:8080`). |
| `MINIAPP_TRUST_PROXY` | `0` | `1` — брать IP клиента из `X-Real-IP`/`X-Forwarded-For` (только за своим nginx). |

Пример — `.env.example`.

### Ключ шифрования

```bash
python3 -c "import os,base64;print(base64.b64encode(os.urandom(32)).decode())"
```

Храните ключ отдельно от базы (например, в `EnvironmentFile` с правами `600`) и в резервной копии
секретов. Шифруются данные Apple ID (`associated_data = offer_id`, оба поля одним блобом, поэтому их
нельзя ни переставить, ни перенести на другое предложение) и коды 2FA (`associated_data = id запроса`).
Формат блоба: версия (1 байт) + nonce (12 байт) + шифротекст с тегом.

## Настройка бота

1. **@BotFather** → `/newbot` (или существующий бот) → токен в `BOT_TOKEN`.
2. Мини-приложение — любой из вариантов:
   * `/newapp` → выбрать бота → указать URL `https://market.example.com/` (ссылка вида `t.me/<bot>/<app>`);
   * или `/mybots` → бот → *Bot Settings* → *Menu Button* → URL `https://market.example.com/`.
3. Платежи Stars не требуют провайдера: счёт создаётся `createInvoiceLink` с валютой `XTR`.
4. Вебхук (секрет — значение `MINIAPP_WEBHOOK_SECRET`):

```bash
curl -s "https://api.telegram.org/bot$BOT_TOKEN/setWebhook" \
  -H 'Content-Type: application/json' \
  -d '{
        "url": "https://market.example.com/api/v1/tg/webhook",
        "secret_token": "'"$MINIAPP_WEBHOOK_SECRET"'",
        "allowed_updates": ["pre_checkout_query", "message"],
        "drop_pending_updates": true
      }'
curl -s "https://api.telegram.org/bot$BOT_TOKEN/getWebhookInfo"
```

> Если этот же бот уже работает через long polling (`bot/`), вебхук его отключит — используйте
> для маркета отдельного бота.

Сервер обрабатывает `pre_checkout_query` (заказ существует, принадлежит плательщику, в статусе
`pending_payment`, не просрочен, сумма и валюта `XTR` совпадают — иначе `ok=false` с текстом по-русски),
`message.successful_payment` (идемпотентно по `telegram_payment_charge_id`; платёж, который не удалось
сопоставить с заказом, автоматически возвращается `refundStarPayment`) и `/start` (кнопка открытия
мини-приложения).

## Продакшен

### systemd

`/etc/systemd/system/signum-market.service`:

```ini
[Unit]
Description=Signum Market (Telegram Mini App)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=signum
Group=signum
WorkingDirectory=/opt/signum/miniapp/server
EnvironmentFile=/etc/signum-market.env
ExecStart=/opt/signum/miniapp/server/.venv/bin/python -m signum_market
Restart=on-failure
RestartSec=3
StateDirectory=signum-market
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/signum-market

[Install]
WantedBy=multi-user.target
```

```bash
sudo install -m 600 -o root .env.example /etc/signum-market.env   # заполнить
sudo systemctl daemon-reload && sudo systemctl enable --now signum-market
journalctl -u signum-market -f
```

Сервер рассчитан на **один процесс** (SQLite, лимиты частоты в памяти) — не запускайте несколько копий.

### nginx

```nginx
server {
    listen 443 ssl http2;
    server_name market.example.com;

    ssl_certificate     /etc/letsencrypt/live/market.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/market.example.com/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_cache shared:SSL:10m;

    client_max_body_size 64k;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 30s;
    }
}

server {
    listen 80;
    server_name market.example.com;
    return 301 https://$host$request_uri;
}
```

С nginx включите `MINIAPP_TRUST_PROXY=1` и оставьте `MINIAPP_HOST=127.0.0.1`. Заголовки безопасности
(CSP, HSTS, `nosniff`, `Referrer-Policy`, `Permissions-Policy`) ставит сам сервер.

### Резервное копирование

```bash
sqlite3 /var/lib/signum-market/market.db ".backup '/backup/market-$(date +%F).db'"
```

## Правила и расчёты

| Что | Как |
|---|---|
| Ожидание оплаты | 30 мин, затем `expired`; слот освобождается. |
| Слоты | `slots_left = slots − заказы в статусах pending_payment/paid/delivered/completed/disputed`. Создание заказа проверяет и занимает слот в одной транзакции. `expired`/`refunded` слот освобождают. Повторный `POST /orders` того же покупателя на то же предложение возвращает его неоплаченный заказ. Не больше 5 неоплаченных заказов на покупателя. |
| Окно доступа | `access_until = paid_at + 24 ч`: раскрытие данных и 2FA только в статусах `paid`/`delivered` до этого момента. Первое раскрытие: `paid → delivered`, `revealed = true`, запись `order.reveal` в журнал. |
| Автозавершение | `paid`/`delivered` без подтверждения и спора → `completed` через 24 ч после `access_until`. |
| 2FA | Запрос — не чаще 1 раза в 60 с (`429` + `Retry-After`), не больше 5 на заказ (`409 twofa_limit`). Новый запрос закрывает предыдущий. Продавцу приходит сообщение бота (без секретов). Ожидание ответа продавца — 10 мин. Код: ровно 6 цифр, хранится зашифрованным, виден покупателю 5 мин, затем стирается фоновой задачей. |
| Рейтинг | `(5·completed + 1·(disputed+refunded) + 4.0·5) / (completed + disputed + refunded + 5)`, одна цифра после запятой. Новый продавец — 4.0. Спор, закрытый в пользу продавца, считается как завершённый. |
| `verified` | Продавец одобрен, ≥ 10 завершённых продаж и рейтинг ≥ 4.5. |
| `sales` | Число завершённых (`completed`) заказов. |
| Баланс продавца | `balance_stars` — сумма по `completed`, `pending_stars` — по `paid`/`delivered`/`disputed`; в обоих случаях за вычетом комиссии: `price − floor(price·commission/100)`. |
| `sales_7d`, `revenue_7d` | По дате оплаты (UTC), 7 значений от старого к новому, без возвращённых. `revenue_stars` — оборот оплаченных невозвращённых заказов. |
| Приостановленный продавец | Сохраняет роль `seller` и доступ к панели (может ответить на 2FA, снять предложения), но не создаёт и не включает предложения; его предложения скрыты из каталога. |
| Удаление предложения | Мягкое; данные Apple ID стираются, когда по предложению не осталось открытых заказов. |

## Безопасность

* initData проверяется на каждом запросе: `secret = HMAC_SHA256("WebAppData", BOT_TOKEN)`,
  data-check-string — все поля, кроме `hash` (поле `signature` входит), отсортированные и через `\n`;
  `hmac.compare_digest`; `auth_date` не старше TTL и не из будущего более чем на 60 с; дубли ключей отвергаются.
  Пользователь берётся только из подписанных данных и обновляется в базе при каждом запросе.
* Роли проверяет сервер; чужие заказы/предложения/запросы 2FA → `404`. Заблокированный → `403 banned`
  везде, кроме `GET /me`.
* Пароль Apple ID отдаётся только покупателю через `POST /orders/{id}/reveal`; продавцу — только
  `apple_id_masked`. Ответ раскрытия не сохраняется в таблице идемпотентности.
* Лимиты (скользящее окно): IP 300/мин, пользователь 120/мин; `POST /orders` 10/мин,
  `/reveal` 10/мин, `POST …/2fa` 10/мин, изменения `/seller/offers` 20/мин; неверный initData 30/мин с IP.
* `X-Idempotency-Key` (8–128 символов `A-Za-z0-9_-`, необязателен): успешный ответ хранится 24 ч на
  пару «пользователь + метод и путь»; повтор с тем же телом возвращает его с `Idempotent-Replayed: true`,
  с другим телом — `409 idempotency_mismatch`.
* Тело запроса ≤ 64 КБ (`413`), изменяющие запросы с телом — только `application/json` (`415`).
* Журнал и логи без секретов: в `details` пишутся только имена изменённых полей; дополнительно
  вырезаются e-mail и 6-значные числа.
* CSP для HTML: три директивы контракта + те же уточнения, что в мета-теге `web/index.html`
  (`style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self'; connect-src 'self';
  object-src 'none'; base-uri 'self'; form-action 'none'`). Для JSON — `default-src 'none'`.

## Дополнения к контракту

* `GET /api/v1/seller/apply` → `SellerApplication | null` — текущая заявка (например, чтобы показать
  комментарий администратора после отказа).
* Коды ошибок сверх базовых: `not_paid`, `not_available`, `access_expired`, `own_offer`,
  `seller_unavailable`, `offer_inactive`, `sold_out`, `too_many_pending`, `twofa_limit`, `twofa_closed`,
  `duplicate_offer`, `too_many_offers`, `already_seller`, `invalid_status`, `invalid_transition`,
  `duplicate_app`, `idempotency_mismatch`, `idempotency_in_progress`, `payload_too_large` (413),
  `unsupported_media_type` (415), `telegram_unavailable` (503), `refund_failed` (502). Все — с HTTP-статусом
  по смыслу (`409` для конфликтов состояния) и русским `message`.

## Структура

```
signum_market/
  config.py        переменные окружения
  auth.py          проверка initData
  crypto.py        AES-256-GCM
  db.py            SQLite, миграции, однопоточный executor
  repo.py          общие запросы и сериализация в формы types.ts
  security.py      заголовки, CORS, ошибки, лимиты тела, initData, частота
  idempotency.py   X-Idempotency-Key
  ratelimit.py     скользящее окно
  audit.py         журнал (без секретов)
  payments.py      pre_checkout_query / successful_payment
  telegram_api.py  createInvoiceLink, sendMessage, refundStarPayment, answerPreCheckoutQuery
  routes/          public, buyer, seller, admin, webhook, dev
  tasks.py         фоновые задачи (каждые 15 с)
  seed.py          каталог и демо-данные
  app.py           create_app + раздача web/dist
tests/             pytest + pytest-aiohttp
tools/make_initdata.py
```
