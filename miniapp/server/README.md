# Signum Market — сервер Telegram Mini App и бота

Бэкенд маркетплейса установок iOS-приложений с Apple ID продавцов. Оплата — ЮKassa (рубли)
или Telegram Stars. Тот же сервер обрабатывает вебхук бота.
API и формы данных — [`../CONTRACT.md`](../CONTRACT.md) (ревизия 2) и
[`../web/src/api/types.ts`](../web/src/api/types.ts).

Стек: Python 3.13, aiohttp 3.12 (сервер и HTTP-клиент), SQLite (WAL, внешние ключи),
`cryptography` (AES-256-GCM), pydantic v2, ipatool (вход в Apple ID продавцов). Один процесс, одна база.

## Быстрый старт (разработка)

```bash
cd miniapp/server
python3.13 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt

# Тесты
.venv/bin/python -m pytest -q

# Локальный сервер с демо-данными: без токена бота, без ключей ЮKassa, ipatool — заглушка
MINIAPP_DEV=1 MINIAPP_ADMIN_IDS=111 .venv/bin/python -m signum_market
# → http://127.0.0.1:8080 (web из ../web/dist, API под /api/v1)

# Подписанный initData для curl (в dev без BOT_TOKEN подписывается dev-токеном)
INIT=$(.venv/bin/python tools/make_initdata.py --id 111 --username admin)
curl -H "Authorization: tma $INIT" http://127.0.0.1:8080/api/v1/me
curl -H "Authorization: tma $INIT" "http://127.0.0.1:8080/api/v1/catalog?sort=price_asc"
curl -H "Authorization: tma $INIT" -H 'Content-Type: application/json' \
     -d '{"offer_id":"off_demo_safe_tbank","device":{"model":"iPhone 15","ios":"18.1"}}' \
     http://127.0.0.1:8080/api/v1/orders
```

В режиме `MINIAPP_DEV=1`:

* без `BOT_TOKEN` initData проверяется dev-токеном (`tools/make_initdata.py` использует его по умолчанию),
  Telegram API — заглушка (сообщения только в лог, `createInvoiceLink` → `dev://invoice/<order_id>`),
  имя бота — `signum_market_dev_bot`;
* без ключей ЮKassa платёж — заглушка: `payment_url = dev://pay/<order_id>`;
* `POST /api/v1/dev/orders/{id}/mark-paid` «оплачивает» свой заказ (в проде маршрута нет → `404`);
* драйвер ipatool по умолчанию `fake`: код всегда `123456`, пароль `wrong` — неверный, покупки — тестовый
  каталог плюс одно приложение, которого нет в каталоге (проверка автодобавления);
* при пустой базе создаются демо-продавцы (AppBank, iStore TR, FastInstall, SafeInstall, US Apps) — у каждого
  по одному аккаунту Apple ID с приложениями на продаже и историей продаж, плюс заявки на вывод в разных
  статусах (`pending`, `processing`, `paid`, `rejected`) (`MINIAPP_SEED_DEMO=0` — отключить);
* без `MINIAPP_DATA_KEY` используется фиксированный небезопасный ключ (предупреждение в логе).

Каталог (ВКонтакте, VK Видео, Т-Банк, СберБанк Онлайн, Альфа-Банк, ВТБ Онлайн, Happ, MAX, VK Музыка —
из `src/lib/market.ts`) заполняется при первом запуске всегда, в том числе в проде.

## Переменные окружения

| Переменная | По умолчанию | Описание |
|---|---|---|
| `BOT_TOKEN` | — | Токен бота. Обязателен, если не `MINIAPP_DEV=1`. |
| `MINIAPP_BOT_USERNAME` | getMe | Имя бота без `@` для ссылки возврата `t.me/<bot>?start=<order_id>`. |
| `MINIAPP_ADMIN_IDS` | пусто | Telegram id администраторов через запятую. |
| `MINIAPP_DATA_KEY` | — | Ключ AES-256-GCM: 32 байта в base64. Обязателен в проде. **Потеря ключа = потеря паролей всех аккаунтов.** |
| `MINIAPP_DB_PATH` | `miniapp/server/data/market.db` | Файл SQLite. |
| `MINIAPP_INITDATA_TTL` | `3600` | Максимальный возраст `auth_date` в initData, секунд. |
| `MINIAPP_WEBHOOK_SECRET` | пусто | Секрет вебхука бота (`A-Z a-z 0-9 _ -`). Пусто → вебхук всегда `401`. |
| `MINIAPP_PUBLIC_URL` | пусто | https-адрес мини-приложения; из него строятся web_app-кнопки бота (`<url>/#/orders/<id>`). |
| `MINIAPP_PAYMENTS` | `yookassa` | `yookassa` (валюта RUB) или `stars` (XTR). |
| `MINIAPP_YOOKASSA_SHOP_ID` / `MINIAPP_YOOKASSA_SECRET_KEY` | — | Ключи магазина ЮKassa. Обязательны при `yookassa` вне dev. |
| `MINIAPP_YOOKASSA_IP_CHECK` | `1` | Принимать уведомления ЮKassa только с её адресов. |
| `MINIAPP_IPATOOL_DRIVER` | `real` (`fake` в dev) | Драйвер входа в Apple ID. `fake` разрешён только при `MINIAPP_DEV=1`. |
| `MINIAPP_IPATOOL_BIN` | `ipatool` | Путь к бинарнику ipatool (тот же, что у бота: majd/ipatool 2.x, `--format json`). |
| `MINIAPP_IPATOOL_HOME` | `<каталог БД>/accounts` | Каталог сессий: по подкаталогу 0700 на аккаунт. Вне веб-корня. |
| `MINIAPP_AUTO_PUBLISH` | `0` | `1` — новые приложения из покупок продавцов сразу видны в каталоге. |
| `MINIAPP_COMMISSION_PERCENT` | `10` | Комиссия площадки (0–100). Фиксируется в заказе при создании. |
| `MINIAPP_PAYOUT_MIN` | `500` | Минимальная сумма заявки на вывод (в валюте магазина). |
| `MINIAPP_PAYOUT_MAX_PENDING` | `3` | Сколько заявок на вывод (`pending` + `processing`) может одновременно ждать у продавца. |
| `MINIAPP_ADMIN_NOTIFY` | `important` | Уведомления админам в бот: `important` — продажи, споры, возвраты, все события выплат, заявки и решения по продавцам; `all` — ещё новые/неоплаченные/завершённые заказы и раскрытие данных; `off` — не писать. |
| `MINIAPP_DEV` | `0` | Режим разработки (см. выше). В проде — только `0`. |
| `MINIAPP_SEED_DEMO` | `1` | При `MINIAPP_DEV=1`: создавать демо-продавцов. |
| `MINIAPP_ALLOWED_ORIGIN` | пусто | Единственный origin для CORS. Если web и API на одном домене — не нужен. |
| `MINIAPP_STATIC_DIR` | `../web/dist` | Собранное web-приложение (SPA: неизвестные пути → `index.html`). |
| `MINIAPP_HOST` / `MINIAPP_PORT` | `127.0.0.1` / `8080` | Адрес сервера (Vite dev-прокси web смотрит на `127.0.0.1:8080`). |
| `MINIAPP_TRUSTED_PROXIES` | — | CIDR прокси через запятую (например `127.0.0.1,::1`). Только для соединений от них читается `X-Forwarded-For` (самый правый адрес не из списка); `X-Real-IP` игнорируется. Нужен для проверки IP ЮKassa и лимитов по IP за nginx. |
| `MINIAPP_TRUST_PROXY` | `0` | Устарело: `1` = `MINIAPP_TRUSTED_PROXIES=127.0.0.1,::1`. |

Пример — `.env.example`.

### Ключ шифрования

```bash
python3 -c "import os,base64;print(base64.b64encode(os.urandom(32)).decode())"
```

Храните ключ отдельно от базы (в `EnvironmentFile` с правами `600`) и в резервной копии секретов.
Шифруются: логин и пароль Apple ID (один блоб, `associated_data = account_id` — блоб нельзя перенести на
другой аккаунт), пароль связки ключей ipatool (`account_id + ":session"`), коды 2FA (`id запроса`).
Формат блоба: версия (1 байт) + nonce (12 байт) + шифротекст с тегом.

## Настройка бота

1. **@BotFather** → `/newbot` → токен в `BOT_TOKEN`.
2. Мини-приложение: `/newapp` → бот → URL `https://market.example.com/`, или
   `/mybots` → бот → *Bot Settings* → *Menu Button* → тот же URL.
3. Вебхук (секрет — значение `MINIAPP_WEBHOOK_SECRET`):

```bash
curl -s "https://api.telegram.org/bot$BOT_TOKEN/setWebhook" \
  -H 'Content-Type: application/json' \
  -d '{
        "url": "https://market.example.com/api/v1/tg/webhook",
        "secret_token": "'"$MINIAPP_WEBHOOK_SECRET"'",
        "allowed_updates": ["message", "callback_query", "pre_checkout_query"],
        "drop_pending_updates": true
      }'
curl -s "https://api.telegram.org/bot$BOT_TOKEN/getWebhookInfo"
```

> Вебхук отключает long polling. Если этот бот уже работает через `bot/`, заведите для маркета отдельного бота.

Что делает бот:

* `/start` — приветствие и кнопка «Открыть Маркет».
* `/start <order_id>` (сюда ЮKassa возвращает покупателя после оплаты) — параметр проверяется
  `^[A-Za-z0-9_-]{1,64}$`, заказ должен принадлежать написавшему (иначе «Заказ не найден.»). Если оплата ещё
  не подтверждена, сервер сам запрашивает платёж у ЮKassa. Оплачен → «Оплата прошла. Продолжите установку.»
  с кнопкой «Продолжить» (`<MINIAPP_PUBLIC_URL>/#/orders/<id>`). Нет → «Оплата ещё не пришла…» с кнопками
  «Открыть заказ» и «Проверить ещё раз» (callback `chk:<id>`, обрабатывается тем же способом).
* Stars: `pre_checkout_query` (заказ, плательщик, сумма, валюта XTR, срок), `successful_payment`
  (идемпотентно по `telegram_payment_charge_id`) → то же «Продолжите установку».
* Уведомления о смене статусов — см. «Уведомления» ниже.

### Уведомления

Все сообщения о смене статусов собраны в `signum_market/notifications.py` (`order_event`, `payout_event`,
`seller_event`). Событие отправляется из того места, где UPDATE действительно изменил строку, поэтому повторы
вебхука оплаты, повторные проходы фоновой задачи и повторы по `X-Idempotency-Key` второго сообщения не дают.
Отправка идёт в фоне: ошибка Telegram или базы пишется в лог (только тип) и не ломает основной запрос.
Админ, выполнивший действие, сам себе не пишет; админ, который сам продавец заказа, получает только сообщение
продавца.

| Событие | Продавцу | Админам | Покупателю |
|---|---|---|---|
| заказ создан | «Новый заказ: …, ждём оплату (15 минут), аккаунт `se***@…` скрыт из каталога» | all | — |
| оплачен | «Заказ оплачен…», кнопка `#/seller/orders` | important: «Новая продажа…», `#/admin/orders` | «Оплата прошла. Продолжите установку.» |
| покупатель открыл данные | «Покупатель открыл данные для входа…» | all | — |
| запрос кода | «Покупатель просит код…», `#/seller/2fa` | — | — |
| продавец прислал код | — | — | «Продавец прислал код…» |
| завершён (покупатель / 24 ч) | «Заказ закрыт… +сумма к балансу» | all | — |
| спор | «Покупатель сообщил о проблеме…» | important | — |
| возврат (админ) | «Заказ закрыт, покупателю оформлен возврат» | important, кроме автора | «оформлен возврат» |
| спор закрыт в пользу продавца | «Спор закрыт в вашу пользу… +сумма» | important, кроме автора | «Спор… закрыт» |
| не оплачен / отменён | «Заказ … не оплачен — аккаунт снова в каталоге» | all | — |
| заявка на вывод создана | «Заявка на вывод … принята», `#/seller/payouts` | important (сумма и способ) | — |
| отменена продавцом | — | important | — |
| взята в работу / выплачена / отклонена | статус, номер операции, причина отказа | important, кроме автора | — |
| заявка продавца | — | important | — |
| одобрен / отклонён / приостановлен / восстановлен | текст решения и комментарий | important, кроме автора | — |

`MINIAPP_ADMIN_NOTIFY`: `important` (по умолчанию), `all` (ещё и строки «all» из таблицы), `off`.

В сообщениях нет данных входа, кодов, реквизитов (номер карты, телефон, адрес кошелька, получатель), текста
спора и Telegram-данных покупателя; аккаунт — только маской. Админам по выплатам — только сумма и способ.

Отправка идёт через очередь в `telegram_api.py`: сообщения в один чат по порядку и не чаще раза в секунду,
всего — не больше ~25 в секунду; на 429 ждём `retry_after` и повторяем один раз; 403 (бот заблокирован)
пропускается молча.

## ЮKassa

1. Личный кабинет ЮKassa → Интеграция → Ключи API: `shopId` и секретный ключ → переменные окружения.
2. Интеграция → HTTP-уведомления: URL `https://market.example.com/api/v1/pay/yookassa/webhook`,
   событие `payment.succeeded` (можно и `payment.canceled` — оно просто подтверждается).
3. Платёж создаётся с `capture: true`, `confirmation.type = redirect`,
   `return_url = https://t.me/<bot>?start=<order_id>`, `metadata.order_id` и заголовком `Idempotence-Key`.
4. Уведомлению сервер не верит: берёт из него только `object.id`, сам запрашивает `GET /v3/payments/{id}`
   (Basic shopId:secretKey) и сверяет `status = succeeded`, сумму, валюту `RUB` и `metadata.order_id`.
   Плюс белый список адресов ЮKassa (`MINIAPP_YOOKASSA_IP_CHECK`). Редирект в бота оплатой не считается.
5. Оплата, которую нельзя провести (неверная сумма, аккаунт уже занят другим после отмены, неизвестный заказ),
   автоматически возвращается (`POST /v3/refunds`). Возврат из админки — тоже через `/v3/refunds`.

## Аккаунты Apple ID продавцов (ipatool)

Как в боте (`bot/signum_bot/ipatool.py`): каждый аккаунт — свой `HOME` (`MINIAPP_IPATOOL_HOME/<account_id>`,
права 0700), сессия хранится в связке ключей ipatool, зашифрованной случайным паролем аккаунта
(`--keychain-passphrase`; сам пароль — в БД под AES-GCM). Команды: `auth login -e … -p … [--auth-code …]`,
`auth info` (имя, регион), `list-purchases -p N -l 100` (история покупок). Одна команда на аккаунт за раз.
Пароль Apple ID передаётся ipatool в аргументах (как в боте) — на сервере не должно быть посторонних
пользователей, которые могут видеть список процессов.

* Добавление: `POST /seller/accounts` → если Apple просит код — `needs_code`, затем `POST …/code`.
  Неверный пароль при добавлении → `422 login_failed`, аккаунт не сохраняется.
* После входа — синхронизация покупок; приложения, которых нет в каталоге, добавляются туда сами
  (скрытыми, пока админ не покажет, если `MINIAPP_AUTO_PUBLISH=0`). Пропавшие из покупок снимаются с продажи.
* Сессия истекла → аккаунт `login_failed` («Нужно войти заново»), `POST …/password` — повторный вход.
* Не больше 5 попыток входа (добавление, код, пароль) в час на продавца → `429`.
* Занятый аккаунт нельзя выключить, удалить или сменить ему пароль → `409 account_busy`.
* Удаление: пароль и сессия стираются, каталог сессии удаляется; тот же Apple ID можно добавить снова.

## Занятость аккаунта

Один аккаунт — один покупатель. Пока по аккаунту есть заказ `pending_payment`/`paid`/`delivered`/`disputed`,
**все** его приложения скрыты из каталога, карточек и ленты продавцов. Гарантия на уровне БД — уникальный
частичный индекс `orders(account_id) WHERE status IN (…)`: два одновременных заказа на один аккаунт
невозможны, второй получает `409 account_busy`. Повторный `POST /orders` того же покупателя на то же
предложение возвращает его неоплаченный заказ.

## Правила и расчёты

| Что | Как |
|---|---|
| Ожидание оплаты | 15 мин (`pay_until`), затем `expired`, аккаунт свободен. `POST /orders/{id}/cancel` — сразу. |
| Новая ссылка | `POST /orders/{id}/pay`: прежняя ссылка, а если платёж ЮKassa отменён — новый платёж. |
| Окно доступа | `access_until = paid_at + 24 ч`: данные и коды только в `paid`/`delivered` до этого момента. Первое раскрытие: `paid → delivered`, запись `order.reveal` в журнал. По истечении без спора — `completed`. |
| iPhone | `POST /orders` несёт `device`; iOS ниже `min_ios` приложения → `422 ios_too_old`. Устройство запоминается (`Me.device`). |
| Коды 2FA | Запрос не чаще 1 раза в 60 с (`429`), не больше 5 на заказ (`409 twofa_limit`). Продавец отвечает 10 мин. Код — ровно 6 цифр, хранится зашифрованным, виден покупателю 5 мин, затем стирается. |
| Рейтинг | `(5·completed + 1·(disputed+refunded) + 4.0·5) / (completed + disputed + refunded + 5)`, одна цифра после запятой. Новый продавец — 4.0. |
| `verified` | Продавец одобрен, ≥ 10 завершённых продаж и рейтинг ≥ 4.5. |
| `sales` | Число завершённых заказов. |
| Баланс | `balance` = доступно к выводу: завершённые продажи (`completed`) за вычетом комиссии `floor(price·commission/100)`, минус выплаченное (`withdrawn_total`) и зарезервированное заявками `pending`/`processing` (`payout_reserved`). `pending_balance` — по `paid`/`delivered`/`disputed`. |
| `sales_7d`, `revenue_7d` | По дате оплаты (UTC), 7 значений от старого к новому, без возвращённых. `revenue` — оборот оплаченных невозвращённых заказов. |
| Приостановленный продавец | Видит кабинет, отвечает на коды, может выключить аккаунт и снять приложения; не добавляет аккаунты и не включает продажу. Его предложения скрыты. |

## Вывод средств

Продавец создаёт заявку `POST /seller/payouts` на карту, по СБП (телефон + банк из справочника) или в
крипту (USDT TRC-20, USDT TON, TON, BTC); админ выплачивает вручную и отмечает результат.

| Шаг | Кто | Маршрут | Статус |
|---|---|---|---|
| Создать | продавец | `POST /seller/payouts` | → `pending` (сумма зарезервирована) |
| Отменить | продавец | `POST /seller/payouts/{id}/cancel` | `pending` → `cancelled` |
| Посмотреть реквизиты | админ | `POST /admin/payouts/{id}/details` | без изменения; запись `payout.view_details` |
| Взять в работу | админ | `POST /admin/payouts/{id}/take` | `pending` → `processing` |
| Выплачено | админ | `POST /admin/payouts/{id}/paid` `{tx_ref?, note?}` | `pending`/`processing` → `paid` |
| Отклонить | админ | `POST /admin/payouts/{id}/reject` `{note}` (3–300) | → `rejected`, сумма снова доступна |

* Создание — одна транзакция `BEGIN IMMEDIATE`: `min_amount ≤ amount ≤ available`, не больше
  `MINIAPP_PAYOUT_MAX_PENDING` ожидающих заявок, не больше 5 новых заявок в час. Ошибки:
  `409 insufficient_balance`, `409 too_many_payouts`, `422 validation` (сумма, реквизиты), `429`.
* Реквизиты проверяются в `signum_market/payout_validation.py` (Луна, телефон РФ → `+7XXXXXXXXXX`,
  банк из справочника, контрольные суммы адресов: base58check TRC-20, CRC16 TON, bech32/bech32m и
  base58check BTC) и хранятся зашифрованными (aad = id заявки / id сохранённых реквизитов).
  Наружу — только маска; полные — только админу через `/details` (`no-store`, журнал, 60 в час).
* Новые реквизиты запоминаются (`save` ≠ `false`), повторы не дублируются (HMAC на подключе ключа
  данных); `DELETE /seller/payouts/saved/{id}` — мягкое удаление со стиранием шифротекста.
* Бот: админам — «Новая заявка на вывод: <сумма>, <способ>» с кнопкой `#/admin/payouts`; продавцу —
  «Выплата отправлена» / «Заявка на вывод отклонена: <причина>». Реквизитов в сообщениях нет.
* Только одобренный и не приостановленный продавец; заблокированный пользователь — `403 banned`.

### Справочник банков СБП

`signum_market/sbp_banks.json` — участники СБП из каталога НСПК (`id` — 12-значный идентификатор
участника, `aliases` — прежние названия для поиска). Отдаётся в `GET /seller/payouts/options`
вместе с `sbp_banks_updated_at`. Обновление (затем перезапуск сервиса):

```bash
.venv/bin/python tools/update_sbp_banks.py                  # скачать https://qr.nspk.ru/proxyapp/c2bmembers.json
.venv/bin/python tools/update_sbp_banks.py --from c2bmembers.json   # из локального файла
.venv/bin/python tools/update_sbp_banks.py --dry-run        # показать, не записывая
```

Скрипт берёт только 12-значные id, обрезает названия до 80 символов, вырезает управляющие символы,
сохраняет порядок источника и уже известные синонимы; если разобрано меньше 50 банков — файл не меняется.

## Безопасность

* initData на каждом запросе: `secret = HMAC_SHA256("WebAppData", BOT_TOKEN)`, data-check-string — все поля,
  кроме `hash` (поле `signature` входит), по алфавиту через `\n`; `hmac.compare_digest`; `auth_date` не старше
  TTL и не из будущего более чем на 60 с; дубли ключей отвергаются. Пользователь — только из подписанных данных.
* Роли проверяет сервер; чужие заказы, аккаунты, запросы кодов → `404`. Заблокированный → `403 banned`
  везде, кроме `GET /me`.
* Пароль Apple ID отдаётся только покупателю через `POST /orders/{id}/reveal`; продавцу и админу — только
  `apple_id_masked`. Ответ раскрытия не сохраняется для идемпотентности.
* Лимиты (скользящее окно): IP 300/мин, пользователь 120/мин; `POST /orders` и `/pay` 10/мин, `/reveal` 10/мин,
  коды 10/мин, `/seller/accounts*` 20/мин; неверный initData 30/мин с IP; вход в Apple ID 5/час на продавца;
  заявки на вывод 5/час на продавца, раскрытие реквизитов выплат 60/час на админа.
* `X-Idempotency-Key` (8–128 символов `A-Za-z0-9_-`, необязателен): успешный ответ хранится 24 ч на пару
  «пользователь + метод и путь»; повтор с тем же телом — тот же ответ (`Idempotent-Replayed: true`),
  с другим — `409 idempotency_mismatch`.
* Тело ≤ 64 КБ (`413`), изменяющие запросы с телом — только `application/json` (`415`).
* Журнал и логи без секретов; дополнительно из `details` вырезаются e-mail и 6-значные числа.
* CSP для HTML: директивы контракта + те же уточнения, что в мета-теге `web/index.html`
  (`style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self'; connect-src 'self';
  object-src 'none'; base-uri 'self'; form-action 'none'`). Для JSON — `default-src 'none'`.

## Коды ошибок сверх базовых

`ios_too_old` (422), `account_busy`, `offer_unavailable`, `own_offer`, `too_many_pending`, `not_paid`,
`not_available`, `access_expired`, `twofa_limit`, `twofa_closed`, `invalid_status`, `invalid_transition`,
`already_seller`, `account_exists`, `too_many_accounts`, `code_not_expected`, `relogin_required`,
`in_progress`, `duplicate_app`, `insufficient_balance`, `too_many_payouts`, `destination_unavailable`,
`idempotency_mismatch`, `idempotency_in_progress` (все 409),
`login_failed`, `code_invalid` (422), `payload_too_large` (413), `unsupported_media_type` (415),
`telegram_unavailable` (503, не удалось создать платёж), `refund_failed`, `apple_unavailable` (502).
Тексты — короткие, по-русски, без технических слов.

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
UMask=0077
StateDirectory=signum-market
StateDirectoryMode=0700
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

Сервер рассчитан на **один процесс** (SQLite, лимиты в памяти) — не запускайте несколько копий.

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
        proxy_read_timeout 200s;   # вход в Apple ID через ipatool может идти до 3 минут
    }
}

server {
    listen 80;
    server_name market.example.com;
    return 301 https://$host$request_uri;
}
```

С nginx задайте `MINIAPP_TRUSTED_PROXIES=127.0.0.1,::1` (иначе проверка IP ЮKassa увидит 127.0.0.1) и оставьте
`MINIAPP_HOST=127.0.0.1`. Заголовки безопасности ставит сам сервер.

### Резервное копирование

```bash
sqlite3 /var/lib/signum-market/market.db ".backup '/backup/market-$(date +%F).db'"
```

## Структура

```
signum_market/
  config.py        переменные окружения
  auth.py          проверка initData
  crypto.py        AES-256-GCM
  db.py            SQLite, схема, однопоточный executor
  repo.py          общие запросы и сериализация в формы types.ts
  security.py      заголовки, CORS, ошибки, лимиты тела, initData, частота
  idempotency.py   X-Idempotency-Key
  ratelimit.py     скользящее окно
  audit.py         журнал (без секретов)
  payments.py      создание и проведение оплаты (ЮKassa, Stars), возвраты
  yookassa.py      клиент API ЮKassa, белый список IP
  telegram_api.py  Bot API: сообщения, счета Stars, возвраты, callback
  bot.py           /start, возврат после оплаты, «Проверить ещё раз»
  ipatool.py       драйверы входа в Apple ID: real и fake
  devices.py       список iPhone и версий iOS (данные — devices.json, его же читает демо-режим)
  payouts.py       вывод средств: баланс, шифрование реквизитов, формы ответа
  payout_validation.py  проверка реквизитов: Луна, телефон РФ, адреса TRC-20/TON/BTC с контрольными суммами
  sbp_banks.py     справочник банков СБП (данные — sbp_banks.json)
  routes/          public, buyer, seller, payouts, admin, webhook (бот и ЮKassa), dev
  tasks.py         фоновые задачи (каждые 15 с)
  seed.py          каталог и демо-данные
  app.py           create_app + раздача web/dist
tests/             pytest + pytest-aiohttp (ЮKassa, Telegram и ipatool — фейки)
tools/make_initdata.py
tools/rotate_key.py        смена MINIAPP_DATA_KEY (перешифровка базы)
tools/update_sbp_banks.py  обновление справочника банков СБП
```
