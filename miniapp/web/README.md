# Signum Market — веб-приложение (Telegram Mini App)

Фронтенд мини-аппа Signum Market: каталог приложений, покупка установки, кабинеты продавца и
администратора. Vite 6 + React 18 + TypeScript (strict), `motion`, `lucide-react`,
шрифты Unbounded и Manrope через `@fontsource`. Без Tailwind: токены в CSS-переменных и CSS
рядом с компонентами.

Контракт API и дизайн-бриф — [`../CONTRACT.md`](../CONTRACT.md). Форма данных —
[`src/api/types.ts`](src/api/types.ts) (источник истины, имена полей не менять).

## Запуск

```bash
cd miniapp/web
npm install
npm run dev          # http://localhost:5173, /api проксируется на http://127.0.0.1:8080
npm run dev:mock     # то же, но всегда демо-данные (даже внутри Telegram)
npm run typecheck    # tsc --noEmit
npm run build        # tsc --noEmit && vite build → dist/ (base './', можно класть по любому пути)
npm run build:mock   # сборка с принудительным демо-режимом
npm run preview      # http://localhost:4173 — раздаёт dist/
```

* В dev-режиме мета-тег CSP вырезается плагином (Vite вставляет инлайн-скрипты HMR); в сборке
  он остаётся и совпадает с заголовком сервера.
* Vite не подхватывает `postcss.config.js` десктопного приложения из корня репозитория (в
  `vite.config.ts` задан пустой PostCSS).

## Демо-режим (мок)

Мок включается, если `VITE_API_MODE === "mock"` (`--mode mock`, `npm run dev:mock` / `build:mock`)
**или** dev-сервер Vite открыт не в Telegram. Боевая сборка (`npm run build`) вне Telegram демо не
показывает — только экран «Откройте Маркет в Telegram». Тогда `api` — это `src/api/mock.ts`: всё в памяти, задержки 250–600 мс,
машина состояний заказа и правило занятости аккаунта из контракта.

* Справа сверху — стеклянная плашка «Демо». Она открывает шит: **роль** (покупатель, продавец,
  заявка на проверке, администратор, заблокирован), **валюта** (рубли → «оплата ЮKassa»,
  Telegram Stars → окно счёта), **тема** (как в системе / тёмная / светлая), ссылка на витрину
  компонентов `#/kit` и «Сбросить данные». Роль, валюта и тема запоминаются в `localStorage`.
* Оплата в моке: «Оплатить» → стеклянное окно демо-оплаты («Оплатить» / «Отмена»). Для рублей
  заказ становится `paid` примерно через 1,5 с — клиент узнаёт об этом опросом `GET /orders/{id}`
  (как после возврата из ЮKassa). Для Stars — сразу.
* Код от продавца приходит примерно через 4 с после «Получить код» (случайные 6 цифр).
* Вход в аккаунт продавца: любой Apple ID, пароль от 8 символов, **код 123456**. Вход и
  синхронизация специально длятся 1,5–2,5 с, чтобы было видно состояние ожидания.
* Занятость: аккаунт с заказом в `pending_payment/paid/delivered/disputed` скрывает все свои
  приложения из каталога, экрана приложения и ленты продавцов.
* Мок и переключатель грузятся отдельным чанком — в Telegram с настоящим сервером их код не
  скачивается.

## Структура и владение папками

```
src/
  main.tsx               инициализация Telegram, чистка хэша, выбор api, монтаж фона и стекла
  api/
    types.ts             ФОРМА ДАННЫХ (источник истины, общий с сервером)
    client.ts            fetch-обёртка, ApiError, интерфейс Api, httpApi, devMarkPaid
    mock.ts              мок + mockControl (роль/валюта/сброс)
    index.ts             export let api (выбирается в initApi()), isMockMode, реэкспорт
  lib/
    telegram.ts          обёртка Telegram.WebApp (см. ниже)
    payments.ts          openPayment(), usePollOrder(), демо-оплата
    motion.ts            springs, rise(), staggerContainer, riseItem, pressable
    format.ts            числа, деньги, даты, склонения, stableHue
    labels.ts            русские подписи статусов, категорий, витрин; Tone
    useAsync.ts          useAsync, useInterval, useNow
  styles/tokens.css      токены обеих тем
  styles/base.css        сброс, типографика (.t-display…), .page, .stack/.row, h-scroll
  components/ui/*        ДИЗАЙН-СИСТЕМА (владелец — фундамент; менять осторожно)
  app/*                  оболочка, роутинг, гарды, демо (владелец — фундамент)
  app/kit/KitPage.tsx    витрина всех компонентов (#/kit)
  features/buyer/*       экраны покупателя      ← агент экранов покупателя
  features/seller/*      экраны продавца        ← агент экранов продавца/админа
  features/admin/*       экраны администратора  ← агент экранов продавца/админа
  features/shared/*      Rating, Placeholder (можно расширять)
  features/features.css  стили заготовок (можно переписать)
```

Экраны в `features/*` — **заготовки**. Заменяйте их содержимое целиком, но сохраняйте путь к
файлу и `export default` — их импортирует `src/app/routes.tsx`.

## Маршруты (HashRouter)

| Путь | Файл | Доступ |
|---|---|---|
| `/` | `features/buyer/MarketPage` | все |
| `/app/:appId` | `features/buyer/AppPage` (+ `CheckoutSheet`, `DevicePicker`) | все |
| `/orders` | `features/buyer/OrdersPage` | все |
| `/orders/:orderId` | `features/buyer/OrderPage` | все; открывается и по прямой ссылке из бота |
| `/profile` | `features/buyer/ProfilePage` (заявка «Стать продавцом») | все |
| `/seller` | `features/seller/SellerHomePage` | `seller_status === "approved"` |
| `/seller/accounts` | `features/seller/SellerAccountsPage` (добавление аккаунта — шит внутри) | продавец |
| `/seller/accounts/:accountId` | `features/seller/SellerAccountPage` (покупки, «продавать», цена) | продавец |
| `/seller/2fa` | `features/seller/SellerTwoFaPage` | продавец |
| `/seller/orders` | `features/seller/SellerOrdersPage` | продавец |
| `/seller/payouts` | `features/seller/SellerPayoutsPage` (история выводов, отмена ждущей заявки; `?withdraw=1` открывает шит вывода) | продавец |
| `/admin` | `features/admin/AdminHomePage` | `roles` содержит `admin` |
| `/admin/sellers`, `/admin/orders`, `/admin/apps`, `/admin/users`, `/admin/audit` | `features/admin/Admin*Page` | админ |
| `/admin/payouts` | `features/admin/AdminPayoutsPage` (вкладки Новые / В работе / Выплачено / Отклонено, `?status=`) | админ |
| `/kit` | `app/kit/KitPage` | скрытый, витрина компонентов |

* Гарды (`app/routes.tsx → guarded`): не-продавцу на `/seller*` показывается экран «Раздел для
  продавцов» (с учётом `pending/rejected/suspended`), не-админу на `/admin*` — «Такой страницы нет».
  Заблокированный (`me.banned`) видит только экран блокировки.
* Таб-бар виден на корнях вкладок: Маркет, Заказы, [Продажи — одобренный продавец],
  [Админ — админ], Профиль. На вложенных экранах его нет — там Telegram `BackButton`
  (в браузере — своя стеклянная кнопка в шапке).
* «Назад»: если истории нет (холодный старт по ссылке `#/orders/<id>`), ведёт к родителю
  (`/orders`), иначе `navigate(-1)`.
* Холодный старт: `normalizeLaunchHash()` убирает из хэша параметры `tgWebApp…`, которые
  дописывает Telegram, — HashRouter видит чистый маршрут. `start_param = order_<id>` →
  переход на `/orders/<id>`.
* Переходы: глубже — слайд справа, назад — слева, между вкладками — проявление
  (`AnimatePresence mode="popLayout"`, поэтому работают shared-element `layoutId`).

## Данные и API

```ts
import { api, errorMessage, isApiError, newIdempotencyKey } from "../../api";

const { data, loading, error, reload, setData } = useAsync((signal) => api.orders.list({ signal }), []);

try {
  const res = await api.orders.create({ offer_id, device }, { idempotencyKey: key }); // ретрай с тем же ключом безопасен
} catch (e) {
  toast.error(errorMessage(e)); // текст сервера как есть (account_busy, ios_too_old, banned…)
}
```

* Группы: `api.me()`, `api.updateDevice()`, `api.devices()`, `api.catalog.{list, app}`,
  `api.orders.{create, list, get, pay, cancel, reveal, requestTwoFa, getTwoFa, confirm, dispute}`,
  `api.seller.{apply, application, dashboard, accounts, addAccount, submitCode, changePassword,
  syncAccount, setAccountEnabled, deleteAccount, accountApps, updateAccountApp, orders, twoFa,
  answerTwoFa, payouts.{options, list, create, cancel, deleteSaved}}`, `api.admin.{stats, sellers,
  sellerAction, sellerAccounts, apps, createApp, updateApp, orders, refund, resolve, users,
  userAction, audit, payouts.{list, details, take, paid, reject}}`. Списки возвращаются в форме
  контракта: `{ items: [...] }`.
* Последний аргумент — опции: `{ signal?, timeoutMs?, idempotencyKey? }`. Таймаут по умолчанию
  15 с; вход/код/пароль/синхронизация аккаунта продавца — 200 с (вход в Apple ID долгий —
  показывайте спокойное ожидание).
* `ApiError { status, code, message, retryAfter }`; `status 0` — сеть (`network`), таймаут
  (`timeout`) или отмена (`aborted`).
* Me: `useMe()` из `app/MeProvider` → `{ me, reload, setMe, isSeller, isAdmin }`. Валюта —
  `me.currency`, её же отдаёт `useCurrency()`.

### Оплата

```ts
import { openPayment, usePollOrder } from "../../lib/payments";

const res = await api.orders.create({ offer_id, device });
const outcome = await openPayment(res); // "opened" | "paid" | "cancelled" | "failed" | "pending"
navigate(`/orders/${res.order.id}`);

// на экране заказа: пока pending_payment — опрос каждые 3 с и при возврате в приложение
usePollOrder(order, (id) => api.orders.get(id), setOrder);
```

`openPayment`: `redirect` → `openExternal(payment_url)` (только белый список), `stars_invoice` →
`openInvoice`, `mock://…` → демо-окно, `dev://…` (сервер с `MINIAPP_DEV=1`) → ссылку не
открываем, вызываем `POST /dev/orders/{id}/mark-paid`. Статус окна — не подтверждение оплаты,
истина только в `Order.status`.

### Вывод средств

* `features/seller/payouts/validate.ts` — общие проверки (их же использует мок): Луна и формат
  карты `0000 0000 0000 0000`, платёжная система по BIN (Мир / Visa / Mastercard / UnionPay),
  маска телефона `+7 (999) 123-45-67` и нормализация в `+7XXXXXXXXXX`, поиск банка (регистр и ё/е
  не важны, учитываются прежние названия), форма крипто-адреса по сети (контрольные суммы
  проверяет сервер), сумма (минимум и доступно).
* `WithdrawSheet` — сумма → способ и реквизиты (сохранённые сверху, «Новые реквизиты») →
  проверка → `SuccessBurst`. Ключ идемпотентности на каждую попытку отправки. Для СБП выбор банка
  обязателен (`BankPicker`: «Популярные» — первые 12 из справочника, затем «Все банки» А–Я).
  Номер карты, телефон и адрес живут только в состоянии шита и стираются при закрытии и после
  отправки; в `localStorage` и в логи не попадают. Буфер читается только по кнопке «Вставить».
* `common.tsx` — `PayoutStatusPill`, `MethodIcon`, `CardBrandMark` (своя упрощённая марка, без
  чужих логотипов), `BankAvatar` (буква на стабильном оттенке).
* Админ: `admin/components/PayoutDetailsSheet` — полные реквизиты по `POST …/details` (каждое
  открытие — в журнал), копирование с очисткой буфера через минуту; реквизиты прячутся через 60 с,
  при уходе приложения в фон и при закрытии шита.
* Демо: у продавца уже есть история (выплачено, отклонено, отменено, ждёт) и три сохранённых
  реквизита; в админке — заявки других продавцов во всех статусах. Справочник банков — тот же
  `server/signum_market/sbp_banks.json`.

## Telegram (`src/lib/telegram.ts`)

| Функция | Что делает |
|---|---|
| `initTelegram()` | `ready`, `expand`, `disableVerticalSwipes` (7.7+), тема → `<html data-theme>`, цвета шапки/фона Telegram, инсеты → CSS-переменные, подписки на `themeChanged/viewportChanged/safeAreaChanged/contentSafeAreaChanged` |
| `isInTelegram()`, `getInitData()`, `getUnsafeUser()`, `getStartParam()`, `platform()` | окружение; вне Telegram — `false`/`""`/`null` |
| `useBackButton(onBack \| null)` | показывает BackButton, пока компонент смонтирован; стек: открытый `Sheet` перехватывает «Назад» у страницы |
| `haptic.tap/press/heavy/soft/select/success/warning/error()` | вибро-отклик; в браузере — ничего |
| `openInvoice(link)` | `Promise<"paid" \| "cancelled" \| "failed" \| "pending">` |
| `openExternal(url)` | только `https`: `apps.apple.com`, `itunes.apple.com`, `yoomoney.ru`, `yookassa.ru` и их поддомены (через `openLink`), `t.me` (через `openTelegramLink`); остальное — `false` |
| `appStoreUrl(appStoreId)` | `https://apps.apple.com/app/id…` |
| `confirmDialog(text)`, `setClosingConfirmation(bool)` | нативные диалоги |
| `setThemeOverride("auto" \| "dark" \| "light")`, `onThemeChange(cb)` | тема |

CSS-переменные раскладки: `--inset-top/bottom/left/right` (максимум из `safeAreaInset +
contentSafeAreaInset` Telegram и `env(safe-area-inset-*)`), `--vh-stable`
(`viewportStableHeight`). Класс `.page` уже учитывает их; `.page.has-tabbar` добавляет место под
таб-бар.

## Дизайн-система (`src/components/ui`)

Импорт: `import { Glass, GlassButton, Price, toast } from "../../components/ui";`

Палитра (семантические токены — используйте их, а не «сырые» цвета): `--bg --bg-2 --surface
--surface-2 --hairline --text --text-2 --text-3 --text-4 --accent (мандарин) --accent-ink
--on-accent --success(-ink) --warning(-ink) --danger(-ink) --info(-ink)`. Фрукты для
иллюстраций/акцентов: `--tangerine --grapefruit --lime --sun --plum --berry`. Радиусы
`--r-xs…--r-2xl, --r-pill, --r-squircle`, отступы `--s-1…--s-12`, тени `--shadow-1..3`,
движение `--dur-1..4 --ease-out --ease-spring`. Типографика: `.t-display .t-h1 .t-h2 .t-h3`
(Unbounded), `.t-lg .t-body .t-sm .t-xs .t-eyebrow .t-muted .t-faint .t-accent .t-num .t-mono`.

### Стекло и фон

* **`<LiquidGlassDefs />`**, **`<JuicyBackground />`** — уже смонтированы в `main.tsx` (один раз).
  Настоящее преломление (`backdrop-filter: url(#lg-refract…)`) включается только в Chromium
  (Android, Telegram Desktop) после монтирования SVG (`<html data-lg="refract">`), иначе блюр.
* **`<Glass as? radius? intensity? tint? interactive? refract? flat?>`** — стеклянная подложка.
  `radius`: `"xs"…"2xl" | "pill" | число`; `intensity`: `soft | regular | strong`;
  `tint`: `neutral | tangerine | grapefruit | lime | sun | plum | ink`; `interactive` — блик за
  пальцем; `refract={false}` — без SVG-преломления (для длинных списков и больших карточек).
  `<MotionGlass>` — то же с пропсами motion. `glassClass({…})` — классы для своего элемента
  (добавьте `data-refract="true"`, если нужно преломление).

  ```tsx
  <Glass className="list-group" radius="xl" refract={false}>…</Glass>
  <Glass as="button" type="button" interactive tint="tangerine" onClick={…}>…</Glass>
  ```

### Кнопки и навигация

* **`<GlassButton variant? size? block? loading? icon? iconRight? haptic?>`** — `variant`:
  `primary` (сочная мандариновая, по умолчанию) `| glass | ghost | danger | success`; `size`:
  `sm | md | lg`. Нажатие = scale 0.97 на пружине + haptic. `loading` держит ширину.
  `<GlassButton size="lg" block loading={busy} onClick={pay}>Оплатить 149 ₽</GlassButton>`
* **`<IconButton icon label variant? size? badge?>`** — круглая 44×44, `label` обязателен
  (aria-label).
* **`<TabBar items={[{ to, label, icon, badge?, match? }]} />`** — уже в оболочке.
* **`<SegmentedControl options value onChange size? block? label?>`** — сегменты с
  перетекающим индикатором; `options: { value, label, icon?, badge? }[]`.
* **`<Chip selected? icon? count? onClick>`** — чип-фильтр (кладите в `.h-scroll`).
* **`<Sheet open onClose title? subtitle? footer? dismissible? closeButton? maxHeight?>`** —
  нижний шит: свайп вниз, фон, Esc и Telegram BackButton закрывают; `footer` — липкие кнопки.
* **`<PageHeader title eyebrow? subtitle? actions? lead? compactTitle?>{children?}</PageHeader>`**
  — крупный заголовок, при прокрутке превращается в компактную стеклянную полоску; вне
  Telegram сам рисует «Назад».

### Данные

* **`<Price amount currency? size? prefix? mono?>`** — `149 ₽` или знак звезды + число для
  `XTR`. Валюта по умолчанию — из `me.currency`. Размеры `xs…xl` (lg/xl — Unbounded).
  `<StarGlyph size? mono?>` — сам знак. Текстом: `formatMoney(149, "RUB")` → «149 ₽».
* **`<AppIcon app={{ title, color, icon_url? }} size? shadow? layoutId?>`** — иконка-сквиркл
  (картинка или буква на цвете приложения), цветная тень. `layoutId` — для перехода
  «карточка → экран приложения» (в заготовках: `app-icon-${app.id}`).
* **`<SellerAvatar name size? verified? ring?>`** — стабильный цвет по имени, лаймовая галочка.
* **`<StatusPill status size?>`** — статус заказа по-русски; **`<TonePill tone live? icon?>`** —
  любая капсула (`tone`: `accent | success | warning | danger | info | neutral`).
  Подписи: `ORDER_STATUS`, `ACCOUNT_STATUS`, `SELLER_STATUS`, `TWOFA_STATUS` в `lib/labels.ts`.
* **`<ListRow lead? title subtitle? trail? chevron? onClick?>`** — строка внутри
  `<Glass className="list-group">`; `.list-row__lead-icon` — квадратик под иконку lucide.
* **`<StatCard label value format? icon? tone? caption? spark? wide? onClick?>`** —
  `format="money"` добавляет ₽/звезду; кладите в `.stat-grid` (2 колонки, `wide` — на всю).
* **`<Sparkline data width? height? tone? fill? dot? label?>`** — мини-график, рисуется линией.
* **`<AnimatedNumber value format? duration? fromZero?>`** — счётчик.
* **`<Skeleton w h r>`**, **`<SkeletonText lines>`**, **`<SkeletonRow icon?>`** — загрузка.
* **`<EmptyState art? title text? action? compact?>`** — `art`: `orders | search | seller |
  lock | key | soon | error` (свои SVG-иллюстрации).

### Безопасные данные

* **`<SecretField label value masked? autoHideMs? copyable? icon? copiedText?>`** — пароль
  скрыт точками; «глаз» показывает на 60 с (полоска-таймер), удержание пальцем — пока держишь;
  прячется при уходе приложения в фон; копирование с тостом. `masked={false}` — для Apple ID.
* **`<OtpCode code waiting? expiresAt? onCopy?>`** — 6 крупных цифр, «дыхание» при ожидании,
  переворот цифр при получении, таймер жизни, «Копировать». `copyText(text)` — копирование с
  запасным путём.

### Формы

* **`<Field label hint? error? leading? trailing? …input>`**, **`<TextArea label maxLength
  showCount? …>`** (счётчик 12/500), **`<NumberField label value onChange min? max? step?
  suffix?>`** (кнопки ±, только цифры). Подпись всегда видна, ошибка — под полем, шрифт 16px
  (iOS не зумит).

### Обратная связь и движение

* **`toast(text, opts?)`, `toast.success()`, `toast.error()`, `toast.info()`, `toast.dismiss()`**
  — стеклянные тосты сверху, смахиваются вверх; `opts: { description?, duration?, silent? }`.
  `<Toaster />` уже в оболочке.
* **`<SuccessBurst title? text? size? withHaptic? onDone?>`** — лаймовое кольцо, галочка,
  брызги фруктовых цветов.
* **`<Stagger step? delay? as?>` + `<StaggerItem>`** — появление лесенкой; точечно —
  `<motion.div {...rise(i)} />`.
* **`useLiquidPress({ scale?, hold?, haptic? })`** — пропсы «жидкого» нажатия для любого
  `motion`-элемента.
* `springs` (`lib/motion.ts`): `press, snappy, liquid, gentle, bouncy, sheet, page, layout`.
  `prefers-reduced-motion` уважается везде (`MotionConfig reducedMotion="user"` + CSS).

## Производительность (правила)

* **backdrop-filter — только у «парящего» стекла**: `.glass--chrome` (таб-бар, компактная шапка)
  и `.glass--float` (`<Glass float>`: шиты, тосты, плашка «Демо»). Карточки, списки, чипы, поля и
  стеклянные кнопки лежат на неподвижном градиентном фоне — им хватает полупрозрачной заливки.
* **Фон `JuicyBackground` неподвижен.** Любая анимация под стеклом заставляет пересчитывать
  размытие каждый кадр (было ~100 % GPU в простое).
* **Профиль** (`src/lib/performance.ts`): `<html data-performance="full|lite">`, для самых слабых
  ещё `data-tier="low"` (Telegram Android `LOW` в User-Agent, ≤2 ядер/ГБ, экономия трафика) —
  стекло без blur, фон без пятен. `useRenderProfile().lite` — без «лесенок» и layout-анимаций.
* **motion — через `LazyMotion`**: в коде импорт `m as motion` (strict-режим ругнётся на `motion.`),
  полный набор возможностей — ленивый чанк `src/lib/motionFeatures.ts`.
* **Скелетоны — той же высоты, что контент** (проверяется по CLS), каталог кэшируется
  (`features/buyer/lib.ts`) — «Назад» рисует его сразу и возвращает прокрутку.
* Свёрнутый мини-апп (`deactivated`) ставит CSS-анимации на паузу (`data-active="false"`).

## Тексты

Коротко и по-человечески (см. контракт): «Выберите продавца», «Оплатить 149 ₽», «Код придёт
сюда», «Аккаунт сейчас занят — освободится после заказа». Без технических слов и без
восклицаний и рекламных оборотов.

## Скриншоты

`docs/screens/*.png`, имя `<раздел>-<экран>-<устройство>-<тема>.png`, уменьшены до 60 %:

* `buyer-*` — каталог, продавец, приложение, выбор iPhone, оплата, ожидание, оплачено, заказ, код,
  завершение, заказы, профиль, открытие заказа по ссылке из бота;
* `seller-*` — главная, аккаунты, добавление аккаунта (ожидание, код, готово), покупки аккаунта,
  коды, продажи; `seller-payout-*` — вывод: сумма, карта, выбор банка, СБП, крипта, проверка, история;
* `admin-*` — главная, продавцы и их аккаунты, заказы и возврат, каталог и редактор, люди, журнал;
  `admin-payouts-*` — новые заявки, реквизиты, в работе, отметка о выплате;
* `kit-*` — витрина компонентов `#/kit`.

Снимались Playwright в демо-режиме. Установлен только Chromium, поэтому «iPhone» — это Chromium
размером iPhone 14 Pro, и на нём видно SVG-преломление. На настоящем iPhone (WebKit) стекло
рисуется без преломления: блюр, блик и кромка.
