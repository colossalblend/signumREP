# Signum Market — Telegram Mini App

Маркет для Telegram: продавцы выставляют установку приложений со своих аккаунтов Apple ID,
покупатели платят, получают данные для входа и код и ставят приложение из App Store.
Основа — страница «Маркет» десктопного Signum (`src/pages/Market.tsx`).

| Папка | Что внутри |
|---|---|
| [`CONTRACT.md`](CONTRACT.md) | сценарий, роли, правило занятости аккаунта, все эндпоинты, тексты, дизайн-бриф |
| [`SECURITY.md`](SECURITY.md) | модель угроз, защита, чек-лист перед запуском, остаточные риски |
| [`server/`](server/README.md) | aiohttp + SQLite: API, бот (вебхук), ЮKassa / Telegram Stars, аккаунты Apple ID через ipatool |
| [`web/`](web/README.md) | React + Vite: мини-апп для покупателей, продавцов и админов, Liquid Glass, анимации motion |

## Как устроена покупка

```
Каталог (продавцы сверху, приложения ниже) → приложение → продавец → ваш iPhone → оплата
  → возврат в бота t.me/<bot>?start=<заказ> → «Продолжить установку» → заказ в мини-аппе
  → «Установить» → логин и пароль → «Получить код» → «Всё установилось»
```

Если мини-апп не закрывали, он сам замечает оплату и открывает заказ. Пока у аккаунта продавца
идёт заказ, все его приложения скрыты из каталога.

## Быстрый старт локально

```bash
cd miniapp/web && npm install && npm run build
```

```bash
cd miniapp/server && python3.13 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
```

```bash
cd miniapp/server && MINIAPP_DEV=1 MINIAPP_ADMIN_IDS=<ваш telegram id> .venv/bin/python -m signum_market
```

Сервер отдаёт собранный `web/dist` на http://127.0.0.1:8080. Посмотреть интерфейс без Telegram и
сервера: `cd miniapp/web && npm run dev:mock` — справа сверху «Демо» переключает роли.

Боевой запуск (домен с TLS, бот в BotFather, вебхук, ЮKassa, ipatool, ключ шифрования) — в
[`server/README.md`](server/README.md) и чек-листе [`SECURITY.md`](SECURITY.md).

## Проверено

* `server`: 115 тестов (`.venv/bin/python -m pytest -q`).
* `web`: `npm run typecheck`, `npm run build`.
* Сквозной прогон собранного фронтенда с настоящим сервером в dev-режиме: каталог → продавец →
  iPhone → оплата → заказ → данные → запрос кода; занятый аккаунт пропадает из предложений.
* Не проверено: внутри настоящего Telegram, с боевыми ЮKassa и ipatool, на реальном iPhone.
