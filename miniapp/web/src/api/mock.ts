// Полноценный мок API в памяти (ревизия 2): та же форма, что у httpApi, правдоподобные данные,
// задержки 250–600 мс, машина состояний заказа и правило занятости аккаунта из CONTRACT.md.
//
//   pending_payment ─(оплата)→ paid ─(reveal)→ delivered ─(confirm / 24 ч)→ completed
//         └─(15 мин / cancel)→ expired  └──────(dispute)──────┴→ disputed ─(админ)→ refunded | completed
//
// Аккаунт Apple ID с заказом в pending_payment/paid/delivered/disputed — «занят»: все его
// приложения пропадают из каталога, карточки приложения и ленты продавцов.
// Роль демо-пользователя и валюта переключаются через mockControl (плашка «Демо»).

import deviceData from "../../../server/signum_market/devices.json";
import sbpData from "../../../server/signum_market/sbp_banks.json";
import { registerMockInvoiceHandler } from "../lib/telegram";
import { askMockPayment, registerMockPaymentHandler } from "../lib/payments";
import { ApiError, type Api, type MutateOptions, type ReadOptions } from "./client";
import {
  cardError,
  cryptoAddressError,
  digitsOnly,
  holderError,
  isTonNetwork,
  maskCard,
  maskPhone,
  memoError,
  normalizePhone,
  phoneError,
  recipientError,
  shortAddress,
} from "../features/seller/payouts/validate";
import type {
  AccountApp,
  AdminOrder,
  AdminPayout,
  AdminSeller,
  AdminStats,
  AdminUser,
  AppDetail,
  AppleAccount,
  AuditEntry,
  BuyerDevice,
  CatalogApp,
  Category,
  CreateOrderResponse,
  CreatePayoutRequest,
  CryptoNetwork,
  Credentials,
  Currency,
  DeviceCatalog,
  Me,
  Offer,
  Order,
  OrderStatus,
  PayoutDetails,
  PayoutMethod,
  PayoutOptions,
  PayoutRequest,
  PayoutStatus,
  Role,
  SavedPayoutDestination,
  SbpBank,
  SellerDashboard,
  SellerOrder,
  SellerPublic,
  SellerStatus,
  SellerSummary,
  TwoFaRequest,
  User,
} from "./types";

// ───────────────────────── Персоны ─────────────────────────

export type Persona = "buyer" | "seller" | "seller-pending" | "admin" | "banned";

export const PERSONAS: { id: Persona; label: string; hint: string }[] = [
  { id: "buyer", label: "Покупатель", hint: "Каталог, покупки, свои заказы" },
  { id: "seller", label: "Продавец", hint: "Аккаунты, продажи, коды для покупателей" },
  { id: "seller-pending", label: "Заявка на проверке", hint: "Заявка отправлена, ждёт решения" },
  { id: "admin", label: "Администратор", hint: "Продавцы, споры, каталог, журнал" },
  { id: "banned", label: "Заблокирован", hint: "Как выглядит блокировка" },
];

// ───────────────────────── Утилиты ─────────────────────────

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const COMMISSION = 10;
const PAY_WINDOW = 15 * MIN;
const BUSY: OrderStatus[] = ["pending_payment", "paid", "delivered", "disputed"];

const now = () => Date.now();
const iso = (t: number) => new Date(t).toISOString();
const ago = (ms: number) => iso(now() - ms);

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new ApiError(0, "aborted", "Запрос отменён"));
    const t = window.setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        window.clearTimeout(t);
        reject(new ApiError(0, "aborted", "Запрос отменён"));
      },
      { once: true },
    );
  });
}

const latency = (signal?: AbortSignal) => sleep(250 + Math.random() * 350, signal);
/** Вход в Apple ID на сервере долгий — в демо ждём пару секунд, чтобы было видно состояние ожидания. */
const slow = () => sleep(1400 + Math.random() * 900);
const clone = <T,>(v: T): T => (v === undefined || v === null ? v : (JSON.parse(JSON.stringify(v)) as T));

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

let idSeq = 1000;
const newId = (prefix: string) => `${prefix}_${(++idSeq).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const err = {
  notFound: (m = "Не найдено") => new ApiError(404, "not_found", m),
  forbidden: () => new ApiError(403, "forbidden", "Этот раздел вам недоступен"),
  banned: () => new ApiError(403, "banned", "Доступ к Маркету ограничен"),
  conflict: (m: string) => new ApiError(409, "conflict", m),
  busy: (m = "Аккаунт сейчас занят — освободится после заказа") => new ApiError(409, "account_busy", m),
  validation: (m: string) => new ApiError(422, "validation", m),
  rate: (m: string, s: number) => new ApiError(429, "rate_limited", m, s),
};

function cmpVersion(a: string, b: string): number {
  const pa = a.split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

function mask(appleId: string): string {
  const [local, domain] = appleId.split("@");
  return `${local.slice(0, 2)}***@${domain ?? "icloud.com"}`;
}

// ───────────────────────── Записи «базы» ─────────────────────────

interface SellerRec {
  id: string;
  user: User;
  status: SellerStatus;
  display_name: string;
  about: string;
  contact: string;
  rating: number;
  sales: number;
  verified: boolean;
  joined_at: string;
  submitted_at: string;
  note?: string;
}

interface AppRec {
  id: string;
  title: string;
  bundle_id: string;
  app_store_id: string;
  developer: string;
  category: Category;
  color: string;
  icon_url?: string;
  description: string;
  min_ios: string;
  hidden: boolean;
}

interface PurchaseRec {
  app_store_id: string;
  bundle_id: string;
  title: string;
  developer: string;
  version: string;
  catalog_app_id?: string;
  selling: boolean;
  price: number | null;
  sales: number;
}

type AccountState = "needs_code" | "active" | "login_failed" | "disabled";

interface AccountRec {
  id: string;
  seller_id: string;
  apple_id: string;
  password: string;
  name?: string;
  storefront: string;
  state: AccountState;
  last_sync_at?: string;
  created_at: string;
  error?: string;
  purchases: PurchaseRec[];
}

interface OrderRec {
  id: string;
  buyer_id: number;
  account_id: string;
  app_id: string;
  seller_id: string;
  price: number;
  currency: Currency;
  storefront: string;
  device: BuyerDevice;
  status: OrderStatus;
  created_at: string;
  pay_until: string;
  paid_at?: string;
  access_until?: string;
  revealed: boolean;
  twofa_count: number;
  last_twofa_at?: number;
  dispute_reason?: string;
}

interface TwoFaRec {
  id: string;
  order_id: string;
  status: "waiting" | "answered" | "expired";
  created_at: string;
  answered_at?: string;
  expires_at: string;
  code?: string;
}

/** Полные реквизиты — как в зашифрованной колонке сервера. */
type PayoutSecret = Omit<PayoutDetails, "payout_id" | "method">;

interface PayoutRec {
  id: string;
  seller_id: string;
  method: PayoutMethod;
  amount: number;
  status: PayoutStatus;
  label: string;
  bank_name?: string;
  network?: CryptoNetwork;
  secret: PayoutSecret;
  created_at: string;
  processed_at?: string;
  note?: string;
  tx_ref?: string;
}

interface SavedRec {
  id: string;
  seller_id: string;
  method: PayoutMethod;
  label: string;
  bank_name?: string;
  network?: CryptoNetwork;
  secret: PayoutSecret;
  last_used_at: string;
}

interface UserRec {
  user: User;
  banned: boolean;
  created_at: string;
  device?: BuyerDevice;
}

// ───────────────────────── Справочники ─────────────────────────

// Тот же список, что отдаёт сервер (GET /devices) — один файл на оба.
const DEVICES: DeviceCatalog = { models: deviceData.models, ios_versions: deviceData.ios_versions };

const ME_ID = 700100;
const DEMO_SELLER = "s_demo";
const BOT = "SignumMarketBot";
const ME: User = { id: ME_ID, first_name: "Алина", last_name: "Морозова", username: "alina_m", language_code: "ru" };

const PEOPLE: User[] = [
  { id: 510201, first_name: "Дмитрий", last_name: "Ковалёв", username: "dkovalev" },
  { id: 510202, first_name: "Ксения", username: "ksu_shine" },
  { id: 510203, first_name: "Тимур", last_name: "Галиев" },
  { id: 510204, first_name: "Ольга", last_name: "Петрова", username: "olga_p" },
  { id: 510205, first_name: "Артём", username: "artem_ios" },
  { id: 510206, first_name: "Полина", last_name: "Зуева" },
  { id: 510207, first_name: "Илья", username: "ilya_dev" },
  { id: 510208, first_name: "Нина", last_name: "Белова", username: "ninab" },
  { id: 510209, first_name: "Влад", username: "vlad_spb" },
  { id: 510210, first_name: "Егор", last_name: "Смирнов", username: "egor_sm" },
];

const SELLER_USERS: Record<string, User> = {
  s_appbank: { id: 420001, first_name: "Максим", last_name: "Орлов", username: "appbank_store" },
  s_istore: { id: 420002, first_name: "Emre", last_name: "Yılmaz", username: "istore_tr" },
  s_fast: { id: 420003, first_name: "Сергей", username: "fastinstall" },
  s_safe: { id: 420004, first_name: "Анна", last_name: "Лебедева", username: "safeinstall" },
  s_usa: { id: 420005, first_name: "Kevin", username: "usapps" },
  s_pear: { id: 420006, first_name: "Роман", username: "pear_store" },
  s_masha: { id: 420007, first_name: "Мария", last_name: "Ким", username: "masha_apps" },
  s_old: { id: 420008, first_name: "Олег", username: "oldmarket" },
  s_spam: { id: 420009, first_name: "Best", last_name: "Deals", username: "fast_money_apps" },
};

function seedSellers(): SellerRec[] {
  const s = (id: string, display_name: string, status: SellerStatus, rating: number, sales: number, verified: boolean, days: number, about: string, contact: string, note?: string): SellerRec => ({
    id,
    user: id === DEMO_SELLER ? ME : SELLER_USERS[id],
    status,
    display_name,
    about,
    contact,
    rating,
    sales,
    verified,
    joined_at: ago(days * DAY),
    submitted_at: ago(days * DAY + 2 * HOUR),
    note,
  });
  return [
    s("s_appbank", "AppBank", "approved", 4.9, 3420, true, 420, "Банки и соцсети. На запрос кода отвечаю за минуту.", "@appbank_store"),
    s("s_istore", "iStore TR", "approved", 4.7, 1180, false, 260, "Турецкие аккаунты: медиа и утилиты.", "@istore_tr"),
    s("s_fast", "FastInstall", "approved", 4.8, 940, true, 190, "Быстро и аккуратно. На связи с 9 до 23 по Москве.", "@fastinstall"),
    s("s_safe", "SafeInstall", "approved", 4.6, 1610, false, 330, "Только проверенные аккаунты, без семейного доступа.", "@safeinstall"),
    s("s_usa", "US Apps", "approved", 4.5, 210, false, 75, "Американский регион: сервисы и игры.", "@usapps"),
    s(DEMO_SELLER, "Сочные приложения", "none", 4.8, 64, false, 21, "Данные сразу после оплаты, код — до двух минут.", "@alina_m"),
    s("s_pear", "Pear Store", "pending", 0, 0, false, 1, "Три аккаунта с банками, хочу продавать установки.", "@pear_store"),
    s("s_masha", "Маша Апп", "pending", 0, 0, false, 0.2, "Год помогаю родственникам ставить банки, теперь хочу официально.", "@masha_apps"),
    s("s_old", "Old Market", "suspended", 3.9, 88, false, 300, "Старые версии приложений.", "@oldmarket", "Три спора за неделю"),
    s("s_spam", "Fast$$$ Apps", "rejected", 0, 0, false, 9, "Дёшево, быстро, любые приложения", "@fast_money_apps", "Похоже на перепродажу чужих аккаунтов"),
  ];
}

function seedApps(): AppRec[] {
  const a = (id: string, title: string, bundle_id: string, app_store_id: string, developer: string, category: Category, color: string, description: string, hidden = false): AppRec => ({
    id, title, bundle_id, app_store_id, developer, category, color, description, min_ios: "15.0", hidden,
  });
  return [
    a("vk", "ВКонтакте", "com.vk.vkclient", "564177498", "VK", "social", "#0077FF", "Друзья, сообщества, клипы, музыка и сообщения в одном приложении."),
    a("vk-video", "VK Видео", "com.vk.vkvideo", "1446471760", "VK", "media", "#0077FF", "Фильмы, сериалы, шоу и прямые трансляции."),
    a("tbank", "Т-Банк", "com.tcsbank.ib", "488573820", "Т-Банк", "finance", "#FFDD2D", "Карты, переводы по номеру телефона, инвестиции и кешбэк."),
    a("sber", "СберБанк Онлайн", "ru.sberbankmobile", "492224193", "Сбербанк", "finance", "#21A038", "Платежи, переводы, вклады и кредиты. Вход по Face ID."),
    a("alfa", "Альфа-Банк", "ru.alfabank.mobile.iphone", "1453826808", "Альфа-Банк", "finance", "#EF3124", "Счета и карты, переводы и оплата услуг."),
    a("vtb", "ВТБ Онлайн", "ru.vtb24.mobilebanking", "1466457427", "ВТБ", "finance", "#0A2973", "Переводы через СБП, платежи, вклады и инвестиции."),
    a("happ", "Happ - Proxy Utility", "com.happproxy", "6504287215", "Happ", "utilities", "#5B6CF0", "Клиент прокси с подписками и правилами маршрутизации."),
    a("max", "MAX", "ru.oneme.app", "6480873435", "VK", "messenger", "#2D7BFF", "Чаты, звонки, каналы и мини-приложения."),
    a("vk-music", "VK Музыка", "com.uma.musicvk", "1534578419", "VK", "media", "#FF3347", "Миллионы треков, подкасты и книги. Слушайте без сети."),
    a("gosuslugi", "Госуслуги", "ru.rostelecom.gosuslugi", "1003373542", "Минцифры", "utilities", "#0D4CD3", "Документы, штрафы, налоги и запись к врачу."),
    a("ozon-bank", "Ozon Банк", "ru.ozon.fintech.finance", "1574474311", "Ozon", "finance", "#005BFF", "Карта Ozon Банка, кешбэк баллами и переводы."),
    a("tanks", "Tanks Blitz", "com.lesta.tanksblitz", "1621497036", "Lesta Games", "games", "#D9A21B", "Танковые бои 7 на 7."),
    a("old-client", "Старый клиент", "com.example.oldclient", "1000000001", "Example", "social", "#7A5C6B", "Скрыто из каталога.", true),
  ];
}

// ───────────────────────── Состояние ─────────────────────────

interface World {
  persona: Persona;
  currency: Currency;
  users: Map<number, UserRec>;
  sellers: Map<string, SellerRec>;
  apps: Map<string, AppRec>;
  accounts: Map<string, AccountRec>;
  orders: Map<string, OrderRec>;
  twofa: Map<string, TwoFaRec>;
  payouts: Map<string, PayoutRec>;
  saved: Map<string, SavedRec>;
  /** Заработанное до демо-истории заказов (чтобы было что выводить). */
  carry: Map<string, number>;
  audit: AuditEntry[];
  idem: Map<string, unknown>;
  auditSeq: number;
}

function purchaseFor(w: World, appId: string, price: number | null, sales: number): PurchaseRec {
  const a = w.apps.get(appId)!;
  return { app_store_id: a.app_store_id, bundle_id: a.bundle_id, title: a.title, developer: a.developer, version: "8." + (a.title.length % 9) + ".1", catalog_app_id: a.id, selling: price !== null, price, sales };
}

const EXTRA_PURCHASES: Omit<PurchaseRec, "selling" | "price" | "sales">[] = [
  { app_store_id: "686449807", bundle_id: "ph.telegra.Telegraph", title: "Telegram", developer: "Telegram FZ-LLC", version: "11.5" },
  { app_store_id: "313877526", bundle_id: "ru.yandex.mobile.navigator", title: "Яндекс Навигатор", developer: "Яндекс", version: "21.4" },
  { app_store_id: "570060128", bundle_id: "com.duolingo.DuolingoMobile", title: "Duolingo", developer: "Duolingo", version: "7.62" },
];

function createWorld(persona: Persona, currency: Currency): World {
  const w: World = {
    persona, currency, users: new Map(), sellers: new Map(), apps: new Map(), accounts: new Map(),
    orders: new Map(), twofa: new Map(), payouts: new Map(), saved: new Map(), carry: new Map(), audit: [], idem: new Map(), auditSeq: 1,
  };
  const addUser = (u: User, days: number, banned = false) => w.users.set(u.id, { user: u, banned, created_at: ago(days * DAY) });
  addUser(ME, 45);
  PEOPLE.forEach((p, i) => addUser(p, 5 + i * 9, p.id === 510209));
  Object.values(SELLER_USERS).forEach((u, i) => addUser(u, 100 + i * 30));
  seedSellers().forEach((s) => w.sellers.set(s.id, s));
  seedApps().forEach((a) => w.apps.set(a.id, a));

  // — Аккаунты Apple ID и их покупки (цены — в валюте площадки) —
  const acc = (id: string, seller_id: string, apple_id: string, storefront: string, items: [string, number | null, number][], state: AccountState = "active", days = 60, extra: Partial<AccountRec> = {}) => {
    w.accounts.set(id, {
      id, seller_id, apple_id, password: "Juicy-" + id.slice(-3) + "!pass", name: undefined, storefront, state,
      last_sync_at: state === "active" ? ago(3 * HOUR + days * MIN) : undefined, created_at: ago(days * DAY),
      purchases: items.map(([app, price, sales]) => purchaseFor(w, app, price, sales)), ...extra,
    });
  };
  acc("acc_ab1", "s_appbank", "appbank.main@icloud.com", "RU", [["vk", 149, 410], ["vk-video", 149, 120], ["tbank", 199, 860], ["sber", 199, 790], ["alfa", 199, 450], ["happ", 99, 210], ["max", 129, 90], ["gosuslugi", null, 0]], "active", 300, { name: "Максим О." });
  acc("acc_ab2", "s_appbank", "appbank.two@icloud.com", "RU", [["tbank", 199, 300], ["sber", 199, 280]], "active", 200);
  acc("acc_ab3", "s_appbank", "appbank.media@icloud.com", "RU", [["vk", 149, 160], ["vk-video", 139, 60]], "active", 120);
  acc("acc_is1", "s_istore", "istore.tr@icloud.com", "TR", [["vk", 129, 240], ["happ", 89, 180], ["vk-music", 119, 230]], "active", 240);
  acc("acc_fs1", "s_fast", "fast.install@icloud.com", "RU", [["vk", 199, 90], ["alfa", 209, 120], ["max", 119, 70], ["ozon-bank", 179, 40], ["vtb", 189, 30]], "active", 180);
  acc("acc_fs2", "s_fast", "fast.bank@icloud.com", "RU", [["alfa", 199, 180]], "active", 90);
  acc("acc_sf1", "s_safe", "safe.install@icloud.com", "RU", [["tbank", 179, 870], ["sber", 189, 400], ["vtb", 179, 520], ["gosuslugi", 169, 160]], "active", 320);
  acc("acc_sf2", "s_safe", "safe.second@icloud.com", "RU", [["sber", 185, 240]], "active", 150);
  acc("acc_us1", "s_usa", "usa.apps@icloud.com", "US", [["sber", 219, 95], ["happ", 79, 60], ["tanks", 99, 40]], "active", 70);
  acc("acc_us2", "s_usa", "usa.second@icloud.com", "US", [["happ", 75, 15]], "active", 30);
  acc("acc_old", "s_old", "old.market@icloud.com", "RU", [["vk", 99, 88]], "active", 290);
  acc("acc_dm1", DEMO_SELLER, "alina.juicy@icloud.com", "RU", [["vk", 159, 24], ["tbank", 189, 18], ["happ", 95, 14], ["max", null, 0]], "active", 20, { name: "Алина М." });
  acc("acc_dm2", DEMO_SELLER, "alina.banks@icloud.com", "RU", [["sber", 179, 6], ["alfa", 189, 2]], "active", 12, { name: "Алина М." });
  acc("acc_dm3", DEMO_SELLER, "alina.old@gmail.com", "US", [], "login_failed", 8, { error: "Apple не приняла пароль. Введите новый" });
  acc("acc_dm4", DEMO_SELLER, "juicy.second@icloud.com", "RU", [["vk", 155, 3], ["vk-music", 109, 1]], "active", 5);
  const dm1 = w.accounts.get("acc_dm1")!;
  EXTRA_PURCHASES.forEach((p) => dm1.purchases.push({ ...p, selling: false, price: null, sales: 0 }));

  // — Заказы —
  const order = (id: string, account_id: string, app_id: string, buyer_id: number, status: OrderStatus, createdAgo: number, extra: Partial<OrderRec> = {}): OrderRec => {
    const a = w.accounts.get(account_id)!;
    const p = a.purchases.find((x) => x.catalog_app_id === app_id);
    const created = now() - createdAgo;
    const paidAt = ["paid", "delivered", "completed", "disputed", "refunded"].includes(status) ? created + 2 * MIN : undefined;
    const rec: OrderRec = {
      id, buyer_id, account_id, app_id, seller_id: a.seller_id, price: p?.price ?? 149, currency: w.currency, storefront: a.storefront,
      device: { model: "iPhone 15 Pro", ios: "18.1" }, status, created_at: iso(created), pay_until: iso(created + PAY_WINDOW),
      paid_at: paidAt ? iso(paidAt) : undefined, access_until: paidAt ? iso(paidAt + DAY) : undefined,
      revealed: ["delivered", "completed", "disputed", "refunded"].includes(status), twofa_count: 0, ...extra,
    };
    w.orders.set(id, rec);
    return rec;
  };

  // Заказы демо-покупателя: активные держат «вторые» аккаунты продавцов занятыми.
  order("o_7f3k2a", "acc_ab2", "tbank", ME_ID, "pending_payment", 4 * MIN);
  order("o_9d2m4c", "acc_sf2", "sber", ME_ID, "paid", 12 * MIN);
  const delivered = order("o_4b8x1q", "acc_ab3", "vk", ME_ID, "delivered", 2 * HOUR, { twofa_count: 1 });
  order("o_5j7p3w", "acc_fs2", "alfa", ME_ID, "disputed", 5 * HOUR, { twofa_count: 3, dispute_reason: "Код так и не пришёл: продавец не отвечает больше часа." });
  order("o_2h6n9r", "acc_is1", "happ", ME_ID, "completed", 3 * DAY, { twofa_count: 1 });
  order("o_8c1v5t", "acc_is1", "vk-music", ME_ID, "completed", 12 * DAY);
  order("o_1z4e8y", "acc_sf1", "vtb", ME_ID, "refunded", 20 * DAY, { dispute_reason: "Apple заблокировала аккаунт при входе." });
  order("o_6g2s7u", "acc_fs1", "max", ME_ID, "expired", 2 * DAY);

  // Код, пришедший 40 секунд назад, — чтобы экран заказа сразу показывал цифры.
  w.twofa.set("tf_seed_1", { id: "tf_seed_1", order_id: delivered.id, status: "answered", created_at: ago(70_000), answered_at: ago(40_000), expires_at: iso(now() - 40_000 + 5 * MIN), code: "482915" });

  // Продажи демо-продавца: два занятых аккаунта с запросами кода + история.
  const r = rng(42);
  const pick = <T,>(arr: T[]) => arr[Math.floor(r() * arr.length)];
  const o1 = order("o_sd1", "acc_dm2", "sber", 510202, "delivered", 9 * MIN, { twofa_count: 1 });
  const o2 = order("o_sd2", "acc_dm4", "vk", 510205, "paid", 6 * MIN, { twofa_count: 1, revealed: true });
  [o1, o2].forEach((o, i) => {
    const created = now() - (i + 1) * 45_000;
    w.twofa.set(`tf_wait_${i}`, { id: `tf_wait_${i}`, order_id: o.id, status: "waiting", created_at: iso(created), expires_at: iso(created + 5 * MIN) });
  });
  const closed: OrderStatus[] = ["completed", "completed", "completed", "completed", "completed", "refunded", "expired"];
  for (let i = 0; i < 18; i++) {
    const accId = pick(["acc_dm1", "acc_dm1", "acc_dm2", "acc_dm4"]);
    const apps = w.accounts.get(accId)!.purchases.filter((p) => p.selling);
    order(`o_s${i.toString(36)}${Math.floor(r() * 1e6).toString(36)}`, accId, pick(apps).catalog_app_id!, pick(PEOPLE).id, pick(closed), 30 * MIN + Math.floor(r() * 7 * DAY));
  }
  // Общий поток — для админки.
  const others = [...w.accounts.values()].filter((a) => a.seller_id !== DEMO_SELLER && a.purchases.some((p) => p.selling));
  for (let i = 0; i < 36; i++) {
    const a = pick(others);
    const app = pick(a.purchases.filter((p) => p.selling)).catalog_app_id!;
    order(`o_a${i.toString(36)}${Math.floor(r() * 1e6).toString(36)}`, a.id, app, pick(PEOPLE).id, pick(closed), 40 * MIN + Math.floor(r() * 9 * DAY));
  }
  order("o_dsp2", "acc_us2", "happ", 510207, "disputed", 7 * HOUR, { dispute_reason: "Пишет «Недоступно в вашей стране», установить не получается." });

  seedPayouts(w);

  // — Журнал —
  const seedAudit: [number, number, string, string, string, string?][] = [
    [3 * MIN, ME_ID, "Алина Морозова", "order.reveal", "order:o_4b8x1q", "Показаны данные для входа"],
    [40 * MIN, 0, "Система", "order.expire", "order:o_6g2s7u", "Не оплачен за 15 минут"],
    [2 * HOUR, 420001, "AppBank", "twofa.answer", "order:o_4b8x1q"],
    [5 * HOUR, 1, "Админ", "seller.approve", "seller:s_fast", "Документы в порядке"],
    [9 * HOUR, 1, "Админ", "order.refund", "order:o_1z4e8y", "Аккаунт заблокирован Apple"],
    [1 * DAY, ME_ID, "Алина Морозова", "order.dispute", "order:o_5j7p3w"],
    [1 * DAY + HOUR, 1, "Админ", "user.ban", "user:510209", "Массовые споры без причины"],
    [2 * DAY, 1, "Админ", "seller.suspend", "seller:s_old", "Три спора за неделю"],
    [3 * DAY, 420004, "SafeInstall", "account.add", "account:acc_sf2"],
    [4 * DAY, 1, "Админ", "app.hide", "app:old-client"],
    [6 * DAY, 1, "Админ", "seller.reject", "seller:s_spam", "Похоже на чужие аккаунты"],
    [8 * DAY, 420004, "SafeInstall", "account.sync", "account:acc_sf1"],
  ];
  seedAudit.reverse().forEach(([t, actor, label, action, target, details]) => {
    w.audit.unshift({ id: w.auditSeq++, at: ago(t), actor_id: actor, actor_label: label, action, target, details });
  });

  applyPersona(w, persona);
  return w;
}

// ───────────────────────── Выводы: справочники и сиды ─────────────────────────

const SBP_BANKS: SbpBank[] = (sbpData as { banks: SbpBank[] }).banks;
const SBP_UPDATED_AT: string = (sbpData as { updated_at: string }).updated_at;
const CRYPTO_NETWORKS: PayoutOptions["crypto_networks"] = [
  { id: "USDT_TRC20", label: "USDT · сеть TRON (TRC-20)", hint: "Адрес в сети TRON: начинается с T, 34 символа" },
  { id: "USDT_TON", label: "USDT · сеть TON", hint: "Адрес кошелька TON: 48 символов, обычно начинается с UQ или EQ" },
  { id: "TON", label: "Toncoin · сеть TON", hint: "Адрес кошелька TON: 48 символов, обычно начинается с UQ или EQ" },
  { id: "BTC", label: "Bitcoin · сеть Bitcoin", hint: "Адрес начинается с bc1, 1 или 3" },
];
const NETWORK_SHORT: Record<CryptoNetwork, string> = { USDT_TRC20: "USDT TRC-20", USDT_TON: "USDT TON", TON: "TON", BTC: "BTC" };
const PAYOUT_MIN = 500;
const PAYOUT_MAX_PENDING = 3;
const networkLabel = (n: CryptoNetwork) => NETWORK_SHORT[n] ?? n;
const bankById = (id: string) => SBP_BANKS.find((b) => b.id === id);

function destinationOf(method: PayoutMethod, secret: PayoutSecret): { label: string; bank_name?: string; network?: CryptoNetwork } {
  if (method === "card") return { label: `Карта ${maskCard(secret.card_number ?? "")}` };
  if (method === "sbp") return { label: `СБП · ${secret.sbp_bank_name} · ${maskPhone(secret.sbp_phone ?? "")}`, bank_name: secret.sbp_bank_name };
  return { label: `${networkLabel(secret.crypto_network!)} · ${shortAddress(secret.crypto_address ?? "")}`, network: secret.crypto_network };
}

const sbpSecret = (bankId: string, phone: string, recipient: string): PayoutSecret => ({ sbp_bank_id: bankId, sbp_bank_name: bankById(bankId)?.name ?? "Банк", sbp_phone: phone, sbp_recipient: recipient });

function seedPayouts(w: World) {
  const p = (id: string, seller_id: string, method: PayoutMethod, amount: number, status: PayoutStatus, createdAgo: number, secret: PayoutSecret, extra: Partial<PayoutRec> = {}) => {
    const created = now() - createdAgo;
    const done = status === "paid" || status === "rejected" || status === "cancelled";
    w.payouts.set(id, { id, seller_id, method, amount, status, secret, created_at: iso(created), processed_at: done ? iso(created + 3 * HOUR) : undefined, ...destinationOf(method, secret), ...extra });
  };
  const sv = (id: string, seller_id: string, method: PayoutMethod, usedAgo: number, secret: PayoutSecret) =>
    w.saved.set(id, { id, seller_id, method, secret, last_used_at: ago(usedAgo), ...destinationOf(method, secret) });

  const visa: PayoutSecret = { card_number: "4242424242424242", card_holder: "ALINA MOROZOVA" };
  const trc: PayoutSecret = { crypto_network: "USDT_TRC20", crypto_address: "TQ3hR1n7mXUsEBcE6BtVcBn9GDJN4ux9F2" };
  const tbank = sbpSecret("100000000004", "+79161234567", "Алина Морозова");

  // Демо-продавец: история и сохранённые реквизиты.
  w.carry.set(DEMO_SELLER, 9400);
  p("po_d1", DEMO_SELLER, "crypto", 2500, "paid", 16 * DAY, trc, { tx_ref: "7c1e0d5a9b3f42e8a6d1c0b9f8e7d6c5b4a39281706f5e4d3c2b1a0918273645" });
  p("po_d2", DEMO_SELLER, "card", 3000, "paid", 8 * DAY, visa, { tx_ref: "Операция 48213907" });
  p("po_d3", DEMO_SELLER, "sbp", 1500, "rejected", 5 * DAY, sbpSecret("100000000008", "+79161234567", "Алина Морозова"), { note: "Номер не привязан к Альфа-Банку. Проверьте банк и отправьте заявку снова" });
  p("po_d4", DEMO_SELLER, "card", 800, "cancelled", 3 * DAY, visa);
  p("po_d5", DEMO_SELLER, "sbp", 1200, "pending", 2 * HOUR, tbank);
  sv("sd_1", DEMO_SELLER, "card", 8 * DAY, visa);
  sv("sd_2", DEMO_SELLER, "sbp", 2 * HOUR, tbank);
  sv("sd_3", DEMO_SELLER, "crypto", 16 * DAY, trc);

  // Другие продавцы — для админки.
  w.carry.set("s_appbank", 42000);
  w.carry.set("s_safe", 18000);
  w.carry.set("s_fast", 12500);
  w.carry.set("s_istore", 6000);
  w.carry.set("s_usa", 3000);
  p("po_a1", "s_appbank", "card", 7400, "pending", 25 * MIN, { card_number: "2200700412345679", card_holder: "MAKSIM ORLOV" });
  p("po_a2", "s_safe", "crypto", 3200, "pending", 70 * MIN, { crypto_network: "USDT_TON", crypto_address: "UQBvW8Z5huBkMJYdnfAEM5JqTNkuWX3diqYENkWsIL0XggGG", crypto_memo: "84120577" });
  p("po_a3", "s_fast", "sbp", 5000, "processing", 4 * HOUR, sbpSecret("100000000111", "+79037654321", "Сергей Волков"));
  p("po_a4", "s_istore", "crypto", 2100, "paid", 2 * DAY, { crypto_network: "BTC", crypto_address: "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq" }, { tx_ref: "f4184fc596403b9d638783cf57adfe4c75c605f6356fbc91338530e9831e9e16" });
  p("po_a5", "s_usa", "card", 900, "rejected", 3 * DAY, { card_number: "5555555555554444" }, { note: "Карта иностранного банка — переводим только на российские карты" });
  p("po_a6", "s_appbank", "sbp", 10000, "paid", 6 * DAY, sbpSecret("100000000004", "+79267770011", "Максим Орлов"), { tx_ref: "B6330081245770" });
}

function applyPersona(w: World, persona: Persona) {
  w.persona = persona;
  const demo = w.sellers.get(DEMO_SELLER)!;
  demo.status = persona === "seller" || persona === "admin" ? "approved" : persona === "seller-pending" ? "pending" : "none";
  if (demo.status === "pending") demo.submitted_at = ago(3 * HOUR);
  w.users.get(ME_ID)!.banned = persona === "banned";
}

// ───────────────────────── Управление демо ─────────────────────────

function loadStored<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    if (v && (allowed as readonly string[]).includes(v)) return v as T;
  } catch {
    /* storage недоступен */
  }
  return fallback;
}

function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}

let world = createWorld(
  loadStored("sm.persona", PERSONAS.map((p) => p.id), "buyer"),
  loadStored<Currency>("sm.currency", ["RUB", "XTR"], "RUB"),
);
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((cb) => cb());

export const mockControl = {
  get persona(): Persona {
    return world.persona;
  },
  get currency(): Currency {
    return world.currency;
  },
  setPersona(p: Persona) {
    applyPersona(world, p);
    store("sm.persona", p);
    notify();
  },
  /** RUB — оплата «через ЮKassa» (демо-окно), XTR — «Telegram Stars». */
  setCurrency(c: Currency) {
    world.currency = c;
    store("sm.currency", c);
    notify();
  },
  /** Вернуть демо-данные к исходным. */
  reset() {
    world = createWorld(world.persona, world.currency);
    notify();
  },
  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
};

// ───────────────────────── Занятость и проекции ─────────────────────────

function activeOrderOf(accountId: string): OrderRec | undefined {
  for (const o of world.orders.values()) if (o.account_id === accountId && BUSY.includes(o.status)) return o;
  return undefined;
}

function accountFree(a: AccountRec): boolean {
  const s = world.sellers.get(a.seller_id);
  return a.state === "active" && s?.status === "approved" && !activeOrderOf(a.id);
}

const offerId = (accountId: string, appStoreId: string) => `of_${accountId}_${appStoreId}`;

interface OfferRef {
  account: AccountRec;
  purchase: PurchaseRec;
  app: AppRec;
}

/** Все доступные сейчас предложения: свободный аккаунт × продаваемое приложение из каталога. */
function liveOffers(): OfferRef[] {
  const list: OfferRef[] = [];
  for (const account of world.accounts.values()) {
    if (!accountFree(account)) continue;
    for (const purchase of account.purchases) {
      if (!purchase.selling || purchase.price === null || !purchase.catalog_app_id) continue;
      const app = world.apps.get(purchase.catalog_app_id);
      if (!app || app.hidden) continue;
      list.push({ account, purchase, app });
    }
  }
  return list;
}

function findOffer(id: string): OfferRef | undefined {
  for (const account of world.accounts.values()) {
    for (const purchase of account.purchases) {
      if (offerId(account.id, purchase.app_store_id) === id) {
        const app = purchase.catalog_app_id ? world.apps.get(purchase.catalog_app_id) : undefined;
        return app ? { account, purchase, app } : undefined;
      }
    }
  }
  return undefined;
}

function sellerPublic(s: SellerRec): SellerPublic {
  return { id: s.id, display_name: s.display_name, rating: s.rating, sales: s.sales, joined_at: s.joined_at, verified: s.verified };
}

function offerView(o: OfferRef): Offer {
  return { id: offerId(o.account.id, o.purchase.app_store_id), app_id: o.app.id, seller: sellerPublic(world.sellers.get(o.account.seller_id)!), price: o.purchase.price!, storefront: o.account.storefront };
}

function totalSales(appId: string): number {
  let n = 0;
  for (const a of world.accounts.values()) for (const p of a.purchases) if (p.catalog_app_id === appId) n += p.sales;
  return n;
}

function catalogApp(a: AppRec, offers: OfferRef[], admin = false): CatalogApp {
  const mine = offers.filter((o) => o.app.id === a.id);
  const ratings = mine.map((o) => world.sellers.get(o.account.seller_id)!.rating);
  const app: CatalogApp = {
    id: a.id, title: a.title, bundle_id: a.bundle_id, app_store_id: a.app_store_id, developer: a.developer, category: a.category, color: a.color, icon_url: a.icon_url,
    offers_count: mine.length,
    min_price: mine.length ? Math.min(...mine.map((o) => o.purchase.price!)) : null,
    best_rating: ratings.length ? Math.max(...ratings) : null,
    total_sales: totalSales(a.id),
  };
  if (admin) app.hidden = a.hidden;
  return app;
}

function buyerLabel(id: number): string {
  return "Покупатель #" + ((id * 2654435761) >>> 0).toString(16).slice(0, 4);
}

function sweep() {
  const t = now();
  for (const o of world.orders.values()) {
    if (o.status === "pending_payment" && t > new Date(o.pay_until).getTime()) o.status = "expired";
    if ((o.status === "paid" || o.status === "delivered") && o.access_until && t > new Date(o.access_until).getTime()) o.status = "completed";
  }
  for (const r of world.twofa.values()) {
    if (r.status !== "expired" && t > new Date(r.expires_at).getTime()) {
      r.status = "expired";
      r.code = undefined;
    }
  }
}

function orderView(o: OrderRec): Order {
  const a = world.apps.get(o.app_id)!;
  return {
    id: o.id, status: o.status,
    app: { id: a.id, title: a.title, app_store_id: a.app_store_id, bundle_id: a.bundle_id, color: a.color, icon_url: a.icon_url, developer: a.developer },
    seller: sellerPublic(world.sellers.get(o.seller_id)!),
    price: o.price, currency: o.currency, storefront: o.storefront, device: o.device, created_at: o.created_at,
    pay_until: o.status === "pending_payment" ? o.pay_until : undefined,
    paid_at: o.paid_at, access_until: o.access_until, revealed: o.revealed,
    twofa_requests_left: Math.max(0, 5 - o.twofa_count), dispute_reason: o.dispute_reason,
  };
}

function accountView(a: AccountRec): AppleAccount {
  const busyOrder = activeOrderOf(a.id);
  const status = a.state === "active" && busyOrder ? "busy" : a.state;
  return {
    id: a.id, apple_id_masked: mask(a.apple_id), name: a.name, storefront: a.storefront, status,
    busy_until: busyOrder ? (busyOrder.status === "pending_payment" ? busyOrder.pay_until : busyOrder.access_until) : undefined,
    last_sync_at: a.last_sync_at, apps_total: a.purchases.length, apps_selling: a.purchases.filter((p) => p.selling).length,
    sales: a.purchases.reduce((s, p) => s + p.sales, 0), created_at: a.created_at, error: a.state === "login_failed" ? a.error : undefined,
  };
}

function accountAppView(p: PurchaseRec): AccountApp {
  const app = p.catalog_app_id ? world.apps.get(p.catalog_app_id) : undefined;
  return { app_store_id: p.app_store_id, bundle_id: p.bundle_id, title: p.title, developer: p.developer, icon_url: app?.icon_url, version: p.version, catalog_app_id: p.catalog_app_id, selling: p.selling, price: p.price, sales: p.sales };
}

function sellerOrderView(o: OrderRec): SellerOrder {
  const a = world.apps.get(o.app_id)!;
  return { id: o.id, status: o.status, app_title: a.title, app_color: a.color, account_masked: mask(world.accounts.get(o.account_id)!.apple_id), price: o.price, buyer_label: buyerLabel(o.buyer_id), created_at: o.created_at, paid_at: o.paid_at };
}

function adminOrderView(o: OrderRec): AdminOrder {
  const a = world.apps.get(o.app_id)!;
  return {
    id: o.id, status: o.status, app_title: a.title, app_color: a.color, seller_name: world.sellers.get(o.seller_id)!.display_name,
    account_masked: mask(world.accounts.get(o.account_id)!.apple_id), buyer: world.users.get(o.buyer_id)?.user ?? { id: o.buyer_id, first_name: "Пользователь" },
    price: o.price, created_at: o.created_at, paid_at: o.paid_at, dispute_reason: o.dispute_reason,
  };
}

function adminSellerView(s: SellerRec): AdminSeller {
  return {
    id: s.id, user: s.user, status: s.status, display_name: s.display_name, about: s.about, contact: s.contact, rating: s.rating, sales: s.sales,
    accounts: [...world.accounts.values()].filter((a) => a.seller_id === s.id).length, submitted_at: s.submitted_at, note: s.note,
  };
}

function adminUserView(u: UserRec): AdminUser {
  const orders = [...world.orders.values()].filter((o) => o.buyer_id === u.user.id);
  const spent = orders.filter((o) => ["paid", "delivered", "completed", "disputed"].includes(o.status)).reduce((s, o) => s + o.price, 0);
  const roles: Role[] = ["buyer"];
  const seller = [...world.sellers.values()].find((s) => s.user.id === u.user.id);
  if (seller?.status === "approved") roles.push("seller");
  if (u.user.id === ME_ID && world.persona === "admin") roles.push("admin");
  return { user: u.user, roles, banned: u.banned, orders: orders.length, spent, created_at: u.created_at };
}

function twoFaView(r: TwoFaRec, forSeller = false): TwoFaRequest {
  const v: TwoFaRequest = { id: r.id, order_id: r.order_id, status: r.status, created_at: r.created_at, answered_at: r.answered_at, expires_at: r.expires_at };
  const o = world.orders.get(r.order_id)!;
  if (forSeller) {
    v.app_title = world.apps.get(o.app_id)?.title;
    v.account_masked = mask(world.accounts.get(o.account_id)!.apple_id);
    v.buyer_label = buyerLabel(o.buyer_id);
  } else if (r.status === "answered" && r.code) {
    v.code = r.code;
  }
  return v;
}

function audit(action: string, target: string, details?: string) {
  world.audit.unshift({ id: world.auditSeq++, at: iso(now()), actor_id: ME_ID, actor_label: "Алина Морозова", action, target, details });
}

// ───────────────────────── Гарды ─────────────────────────

const isAdmin = () => world.persona === "admin";
const demoSeller = () => world.sellers.get(DEMO_SELLER)!;

async function read<T>(o: ReadOptions | undefined, fn: () => T, allowBanned = false): Promise<T> {
  await latency(o?.signal);
  if (!allowBanned && world.users.get(ME_ID)!.banned) throw err.banned();
  sweep();
  return clone(fn());
}

async function mutate<T>(o: MutateOptions | undefined, scope: string, fn: () => T, allowBanned = false): Promise<T> {
  await latency(o?.signal);
  if (!allowBanned && world.users.get(ME_ID)!.banned) throw err.banned();
  sweep();
  const key = o?.idempotencyKey ? `${scope}:${o.idempotencyKey}` : null;
  if (key && world.idem.has(key)) return clone(world.idem.get(key) as T);
  const result = fn();
  if (key) world.idem.set(key, clone(result));
  return clone(result);
}

function requireSeller() {
  if (demoSeller().status !== "approved") throw err.forbidden();
}
function requireAdmin() {
  if (!isAdmin()) throw err.forbidden();
}

function myOrder(id: string): OrderRec {
  const o = world.orders.get(id);
  if (!o || o.buyer_id !== ME_ID) throw err.notFound("Заказ не найден");
  return o;
}

function myAccount(id: string): AccountRec {
  const a = world.accounts.get(id);
  if (!a || a.seller_id !== DEMO_SELLER) throw err.notFound("Аккаунт не найден");
  return a;
}

function withinAccess(o: OrderRec): boolean {
  return !!o.access_until && now() < new Date(o.access_until).getTime();
}

function markPaid(o: OrderRec) {
  if (o.status !== "pending_payment") return;
  const t = now();
  o.status = "paid";
  o.paid_at = iso(t);
  o.access_until = iso(t + DAY);
  const p = world.accounts.get(o.account_id)?.purchases.find((x) => x.catalog_app_id === o.app_id);
  if (p) p.sales += 1;
  const s = world.sellers.get(o.seller_id);
  if (s) s.sales += 1;
  world.audit.unshift({ id: world.auditSeq++, at: iso(t), actor_id: 0, actor_label: o.currency === "XTR" ? "Telegram" : "ЮKassa", action: "order.paid", target: `order:${o.id}`, details: `${o.price} ${o.currency}` });
}

function paymentFor(o: OrderRec): CreateOrderResponse {
  return o.currency === "XTR"
    ? { order: orderView(o), payment_kind: "stars_invoice", payment_url: `mock://invoice/${o.id}` }
    : { order: orderView(o), payment_kind: "redirect", payment_url: `mock://pay/${o.id}` };
}

async function askFor(link: string): Promise<OrderRec | null> {
  const o = world.orders.get(link.split("/").pop() ?? "");
  if (!o || o.status !== "pending_payment") return null;
  const app = world.apps.get(o.app_id)!;
  const ok = await askMockPayment({ title: app.title, color: app.color, amount: o.price, currency: o.currency, seller: world.sellers.get(o.seller_id)!.display_name });
  return ok ? o : null;
}

// «ЮKassa»: окно оплаты во «внешнем браузере»; заказ становится paid через ~1.5 с,
// клиент узнаёт об этом опросом GET /orders/{id}.
registerMockPaymentHandler(async (link) => {
  const o = await askFor(link);
  if (!o) return "cancelled";
  const w = world;
  window.setTimeout(() => w === world && markPaid(o), 1500);
  return "opened";
});

// «Telegram Stars»: окно счёта, оплата сразу.
registerMockInvoiceHandler(async (link) => {
  const o = await askFor(link);
  if (!o) return "cancelled";
  await sleep(600);
  markPaid(o);
  return "paid";
});

/** Деньги продавца по правилу контракта: available = заработано − выплачено − в заявках. */
function sellerMoney(sellerId: string) {
  const k = (100 - COMMISSION) / 100;
  let earned = world.carry.get(sellerId) ?? 0;
  for (const o of world.orders.values()) if (o.seller_id === sellerId && o.status === "completed") earned += Math.floor(o.price * k);
  let withdrawn = 0;
  let reserved = 0;
  for (const p of world.payouts.values()) {
    if (p.seller_id !== sellerId) continue;
    if (p.status === "paid") withdrawn += p.amount;
    else if (p.status === "pending" || p.status === "processing") reserved += p.amount;
  }
  return { earned, withdrawn, reserved, available: Math.max(0, earned - withdrawn - reserved) };
}

function payoutView(p: PayoutRec): PayoutRequest {
  return {
    id: p.id, method: p.method, amount: p.amount, currency: world.currency, status: p.status, destination_label: p.label,
    bank_name: p.bank_name, network: p.network, created_at: p.created_at, processed_at: p.processed_at, note: p.note, tx_ref: p.tx_ref,
  };
}

function adminPayoutView(p: PayoutRec): AdminPayout {
  const s = world.sellers.get(p.seller_id)!;
  return { ...payoutView(p), seller: { id: s.id, display_name: s.display_name }, user: s.user, seller_available: sellerMoney(s.id).available };
}

function savedView(r: SavedRec): SavedPayoutDestination {
  return { id: r.id, method: r.method, label: r.label, last_used_at: r.last_used_at };
}

function adminPayout(id: string): PayoutRec {
  const p = world.payouts.get(id);
  if (!p || p.status === "cancelled") throw err.notFound("Заявка не найдена");
  return p;
}

/** Новые реквизиты из тела запроса → секрет; ошибки — 422 с человеческим текстом. */
function secretFromBody(body: CreatePayoutRequest): PayoutSecret {
  const fail = (m: string | null) => {
    if (m) throw err.validation(m);
  };
  if (body.method === "card") {
    if (!body.card) throw err.validation("Укажите карту");
    fail(cardError(body.card.number));
    fail(holderError(body.card.holder ?? ""));
    return { card_number: digitsOnly(body.card.number), card_holder: body.card.holder?.trim() || undefined };
  }
  if (body.method === "sbp") {
    if (!body.sbp) throw err.validation("Укажите телефон и банк");
    fail(phoneError(body.sbp.phone));
    if (!body.sbp.bank_id) throw err.validation("Выберите банк");
    if (!bankById(body.sbp.bank_id)) throw err.validation("Такого банка нет в списке СБП");
    fail(recipientError(body.sbp.recipient));
    return sbpSecret(body.sbp.bank_id, normalizePhone(body.sbp.phone)!, body.sbp.recipient.trim().replace(/\s+/g, " "));
  }
  if (!body.crypto) throw err.validation("Укажите адрес");
  if (!CRYPTO_NETWORKS.some((n) => n.id === body.crypto!.network)) throw err.validation("Выберите сеть");
  fail(cryptoAddressError(body.crypto.network, body.crypto.address));
  const memo = isTonNetwork(body.crypto.network) ? body.crypto.memo?.trim() || undefined : undefined;
  fail(memoError(memo ?? ""));
  return { crypto_network: body.crypto.network, crypto_address: body.crypto.address.trim(), crypto_memo: memo };
}

const sameSecret = (a: PayoutSecret, b: PayoutSecret) => JSON.stringify(a) === JSON.stringify(b);

function sellerDashboardData(): SellerDashboard {
  const s = demoSeller();
  const orders = [...world.orders.values()].filter((o) => o.seller_id === s.id);
  const money = sellerMoney(s.id);
  const startToday = new Date();
  startToday.setHours(0, 0, 0, 0);
  const sold = orders.filter((o) => o.paid_at && o.status !== "refunded");
  const days: number[] = [];
  for (let i = 6; i >= 0; i--) {
    const from = startToday.getTime() - i * DAY;
    days.push(sold.filter((o) => {
      const t = new Date(o.paid_at!).getTime();
      return t >= from && t < from + DAY;
    }).length);
  }
  const accounts = [...world.accounts.values()].filter((a) => a.seller_id === s.id);
  return {
    seller: sellerPublic(s),
    currency: world.currency,
    balance: money.available,
    payout_reserved: money.reserved,
    withdrawn_total: money.withdrawn,
    pending_balance: orders.filter((o) => ["paid", "delivered", "disputed"].includes(o.status)).reduce((sum, o) => sum + o.price, 0),
    commission_percent: COMMISSION,
    sales_today: days[6],
    sales_7d: days,
    pending_2fa: [...world.twofa.values()].filter((r) => r.status === "waiting" && world.orders.get(r.order_id)?.seller_id === s.id).length,
    accounts_active: accounts.filter((a) => a.state === "active" && !activeOrderOf(a.id)).length,
    accounts_busy: accounts.filter((a) => !!activeOrderOf(a.id)).length,
    apps_selling: accounts.filter((a) => a.state === "active").reduce((n, a) => n + a.purchases.filter((p) => p.selling).length, 0),
  };
}

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i;
const CODE_RE = /^\d{6}$/;
const FAKE_CODE = "123456";

/** «Синхронизация» покупок: подмешиваем в аккаунт случайные приложения каталога и пару вне его. */
function syncPurchases(a: AccountRec) {
  const have = new Set(a.purchases.map((p) => p.app_store_id));
  const pool = [...world.apps.values()].filter((x) => !x.hidden && !have.has(x.app_store_id));
  const add = pool.sort(() => Math.random() - 0.5).slice(0, a.purchases.length ? 1 : 5);
  add.forEach((x) => a.purchases.push(purchaseFor(world, x.id, null, 0)));
  if (!a.purchases.some((p) => !p.catalog_app_id)) EXTRA_PURCHASES.slice(0, 2).forEach((p) => a.purchases.push({ ...p, selling: false, price: null, sales: 0 }));
  a.last_sync_at = iso(now());
}

// ───────────────────────── Реализация Api ─────────────────────────

export const mockApi: Api = {
  me: (o) => read(o, mockApiMeSync, true),

  updateDevice: (device, o) =>
    mutate(o, "me.device", () => {
      if (!DEVICES.models.includes(device.model)) throw err.validation("Выберите модель из списка");
      if (!DEVICES.ios_versions.includes(device.ios)) throw err.validation("Выберите версию iOS из списка");
      world.users.get(ME_ID)!.device = { model: device.model, ios: device.ios };
      return mockApiMeSync();
    }),

  devices: (o) => read(o, () => DEVICES),

  catalog: {
    list: (q = {}, o) =>
      read(o, () => {
        const all = liveOffers();
        const offers = q.seller ? all.filter((x) => x.account.seller_id === q.seller) : all;
        const query = (q.query ?? "").trim().toLowerCase();
        const visible = [...world.apps.values()].filter((a) => !a.hidden).map((a) => catalogApp(a, offers)).filter((a) => a.offers_count > 0);
        const counts = new Map<Category, number>();
        visible.forEach((a) => counts.set(a.category, (counts.get(a.category) ?? 0) + 1));
        let items = visible.filter((a) => {
          if (q.category && q.category !== "all" && a.category !== q.category) return false;
          return !query || [a.title, a.developer, a.bundle_id, a.app_store_id].some((f) => f.toLowerCase().includes(query));
        });
        const by = {
          price_asc: (a: CatalogApp, b: CatalogApp) => (a.min_price ?? 0) - (b.min_price ?? 0),
          price_desc: (a: CatalogApp, b: CatalogApp) => (b.min_price ?? 0) - (a.min_price ?? 0),
          rating: (a: CatalogApp, b: CatalogApp) => (b.best_rating ?? 0) - (a.best_rating ?? 0),
          popular: (a: CatalogApp, b: CatalogApp) => b.total_sales - a.total_sales,
        };
        items = items.sort(by[q.sort ?? "popular"]);
        const sellerMap = new Map<string, SellerSummary>();
        const sellerApps = new Map<string, Set<string>>();
        for (const x of all) {
          const s = world.sellers.get(x.account.seller_id)!;
          const cur = sellerMap.get(s.id) ?? { ...sellerPublic(s), apps: 0, min_price: null };
          cur.min_price = cur.min_price === null ? x.purchase.price : Math.min(cur.min_price, x.purchase.price!);
          const set = sellerApps.get(s.id) ?? new Set();
          set.add(x.app.id);
          sellerApps.set(s.id, set);
          cur.apps = set.size;
          sellerMap.set(s.id, cur);
        }
        const labels: Record<Category, string> = { social: "Соцсети", messenger: "Мессенджеры", finance: "Финансы", media: "Медиа", utilities: "Утилиты", games: "Игры" };
        return {
          items,
          sellers: [...sellerMap.values()].sort((a, b) => b.sales - a.sales),
          categories: [
            { id: "all" as const, label: "Все", count: visible.length },
            ...(Object.keys(labels) as Category[]).filter((c) => counts.has(c)).map((c) => ({ id: c, label: labels[c], count: counts.get(c)! })),
          ],
        };
      }),
    app: (appId, o) =>
      read(o, (): AppDetail => {
        const a = world.apps.get(appId);
        if (!a || a.hidden) throw err.notFound("Приложение не найдено");
        const offers = liveOffers().filter((x) => x.app.id === a.id);
        return {
          ...catalogApp(a, offers),
          description: a.description,
          min_ios: a.min_ios,
          offers: offers.sort((x, y) => x.purchase.price! - y.purchase.price!).map(offerView),
        };
      }),
  },

  orders: {
    create: (body, o) =>
      mutate(o, "orders.create", () => {
        const ref = findOffer(body.offer_id);
        if (!ref || ref.app.hidden || !ref.purchase.selling) throw err.notFound("Предложение больше недоступно");
        if (ref.account.seller_id === DEMO_SELLER) throw err.conflict("Нельзя купить своё приложение");
        if (!accountFree(ref.account)) throw err.busy("Этот аккаунт сейчас занят. Выберите другого продавца");
        if (!body.device?.model || !DEVICES.ios_versions.includes(body.device.ios)) throw err.validation("Укажите свой iPhone");
        if (cmpVersion(body.device.ios, ref.app.min_ios) < 0) throw err.validation(`Нужна iOS ${ref.app.min_ios} или новее`);
        const t = now();
        const rec: OrderRec = {
          id: newId("o"), buyer_id: ME_ID, account_id: ref.account.id, app_id: ref.app.id, seller_id: ref.account.seller_id,
          price: ref.purchase.price!, currency: world.currency, storefront: ref.account.storefront, device: { ...body.device },
          status: "pending_payment", created_at: iso(t), pay_until: iso(t + PAY_WINDOW), revealed: false, twofa_count: 0,
        };
        world.orders.set(rec.id, rec);
        return paymentFor(rec);
      }),
    list: (o) => read(o, () => ({ items: [...world.orders.values()].filter((x) => x.buyer_id === ME_ID).sort((a, b) => b.created_at.localeCompare(a.created_at)).map(orderView) })),
    get: (id, o) => read(o, () => orderView(myOrder(id))),
    pay: (id, o) =>
      mutate(o, "orders.pay", () => {
        const ord = myOrder(id);
        if (ord.status !== "pending_payment") throw err.conflict("Заказ уже не ждёт оплаты");
        return paymentFor(ord);
      }),
    cancel: (id, o) =>
      mutate(o, "orders.cancel", () => {
        const ord = myOrder(id);
        if (ord.status !== "pending_payment") throw err.conflict("Отменить можно только неоплаченный заказ");
        ord.status = "expired";
        audit("order.cancel", `order:${ord.id}`);
        return orderView(ord);
      }),
    reveal: (id, o) =>
      mutate(o, "orders.reveal", (): Credentials => {
        const ord = myOrder(id);
        if (ord.status !== "paid" && ord.status !== "delivered") throw err.conflict("Данные открываются только после оплаты");
        if (!withinAccess(ord)) throw err.conflict("Доступ к данным закрыт");
        const acc = world.accounts.get(ord.account_id)!;
        ord.revealed = true;
        if (ord.status === "paid") ord.status = "delivered";
        audit("order.reveal", `order:${ord.id}`, "Показаны данные для входа");
        return { order_id: ord.id, apple_id: acc.apple_id, password: acc.password, storefront: acc.storefront, access_until: ord.access_until! };
      }),
    requestTwoFa: (id, o) =>
      mutate(o, "orders.2fa", (): TwoFaRequest => {
        const ord = myOrder(id);
        if (ord.status !== "paid" && ord.status !== "delivered") throw err.conflict("Код можно получить только после оплаты");
        if (!withinAccess(ord)) throw err.conflict("Доступ к заказу закрыт");
        if (ord.twofa_count >= 5) throw err.rate("Коды по этому заказу закончились. Напишите в поддержку", 0);
        if (ord.last_twofa_at && now() - ord.last_twofa_at < 60_000) {
          const wait = Math.ceil((60_000 - (now() - ord.last_twofa_at)) / 1000);
          throw err.rate(`Новый код можно попросить через ${wait} с`, wait);
        }
        ord.twofa_count += 1;
        ord.last_twofa_at = now();
        const t = now();
        const req: TwoFaRec = { id: newId("tf"), order_id: ord.id, status: "waiting", created_at: iso(t), expires_at: iso(t + 5 * MIN) };
        world.twofa.set(req.id, req);
        // «Продавец» отвечает примерно через 4 секунды.
        const w = world;
        window.setTimeout(() => {
          if (w !== world || req.status !== "waiting") return;
          const at = now();
          req.status = "answered";
          req.answered_at = iso(at);
          req.expires_at = iso(at + 5 * MIN);
          req.code = String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0");
        }, 3500 + Math.random() * 1200);
        return twoFaView(req);
      }),
    getTwoFa: (id, o) =>
      read(o, () => {
        const ord = myOrder(id);
        const list = [...world.twofa.values()].filter((r) => r.order_id === ord.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
        return list[0] ? twoFaView(list[0]) : null;
      }),
    confirm: (id, o) =>
      mutate(o, "orders.confirm", () => {
        const ord = myOrder(id);
        if (ord.status === "completed") return orderView(ord);
        if (ord.status !== "delivered") throw err.conflict("Сначала откройте данные для входа и установите приложение");
        ord.status = "completed";
        audit("order.confirm", `order:${ord.id}`);
        return orderView(ord);
      }),
    dispute: (id, reason, o) =>
      mutate(o, "orders.dispute", () => {
        const ord = myOrder(id);
        const text = reason.trim();
        if (text.length < 10 || text.length > 500) throw err.validation("Опишите проблему: от 10 до 500 символов");
        if (ord.status !== "paid" && ord.status !== "delivered") throw err.conflict("Проблему можно описать только по оплаченному заказу");
        ord.status = "disputed";
        ord.dispute_reason = text;
        audit("order.dispute", `order:${ord.id}`);
        return orderView(ord);
      }),
  },

  seller: {
    apply: (body, o) =>
      mutate(o, "seller.apply", () => {
        const s = demoSeller();
        const name = body.display_name.trim();
        if (name.length < 2 || name.length > 40) throw err.validation("Название: от 2 до 40 символов");
        if (body.about.trim().length < 10 || body.about.length > 500) throw err.validation("Расскажите о себе: от 10 до 500 символов");
        if (body.contact.trim().length < 3 || body.contact.length > 64) throw err.validation("Укажите, как с вами связаться");
        if (s.status === "approved") throw err.conflict("Вы уже продавец");
        if (s.status === "pending") throw err.conflict("Заявка уже на проверке");
        if (s.status === "suspended") throw err.conflict("Продажи приостановлены администратором");
        Object.assign(s, { display_name: name, about: body.about.trim(), contact: body.contact.trim(), status: "pending", submitted_at: iso(now()), note: undefined });
        audit("seller.apply", `seller:${s.id}`);
        return { status: s.status, display_name: s.display_name, about: s.about, contact: s.contact, submitted_at: s.submitted_at };
      }),
    application: (o) =>
      read(o, () => {
        const s = demoSeller();
        if (s.status === "none") return null;
        return { status: s.status, display_name: s.display_name, about: s.about, contact: s.contact, submitted_at: s.submitted_at, note: s.note };
      }),
    dashboard: (o) =>
      read(o, () => {
        requireSeller();
        return sellerDashboardData();
      }),
    accounts: (o) =>
      read(o, () => {
        requireSeller();
        return { items: [...world.accounts.values()].filter((a) => a.seller_id === DEMO_SELLER).sort((a, b) => b.created_at.localeCompare(a.created_at)).map(accountView) };
      }),
    addAccount: (body, o) =>
      slow().then(() => mutate(o, "seller.accounts.add", () => {
        requireSeller();
        if (!EMAIL_RE.test(body.apple_id.trim())) throw err.validation("Apple ID — это почта, например name@icloud.com");
        if (body.password.length < 8 || body.password.length > 128) throw err.validation("Пароль — не короче 8 символов");
        if ([...world.accounts.values()].some((a) => a.apple_id.toLowerCase() === body.apple_id.trim().toLowerCase())) throw err.conflict("Этот аккаунт уже добавлен");
        const rec: AccountRec = { id: newId("acc"), seller_id: DEMO_SELLER, apple_id: body.apple_id.trim(), password: body.password, storefront: "RU", state: "needs_code", created_at: iso(now()), purchases: [] };
        world.accounts.set(rec.id, rec);
        audit("account.add", `account:${rec.id}`);
        return { account: accountView(rec), needs_code: true };
      })),
    submitCode: (id, code, o) =>
      slow().then(() => mutate(o, "seller.accounts.code", () => {
        requireSeller();
        const a = myAccount(id);
        if (a.state !== "needs_code") throw err.conflict("Код сейчас не нужен");
        if (!CODE_RE.test(code)) throw err.validation("Код — 6 цифр");
        if (code !== FAKE_CODE) throw err.validation("Код не подошёл. Проверьте и введите ещё раз");
        a.state = "active";
        a.error = undefined;
        a.name = a.name ?? "Алина М.";
        syncPurchases(a);
        audit("account.login", `account:${a.id}`);
        return accountView(a);
      })),
    changePassword: (id, password, o) =>
      slow().then(() => mutate(o, "seller.accounts.password", () => {
        requireSeller();
        const a = myAccount(id);
        if (activeOrderOf(a.id)) throw err.busy("Аккаунт занят заказом — пароль можно сменить после него");
        if (password.length < 8 || password.length > 128) throw err.validation("Пароль — не короче 8 символов");
        a.password = password;
        a.state = "needs_code";
        a.error = undefined;
        audit("account.password", `account:${a.id}`);
        return { account: accountView(a), needs_code: true };
      })),
    syncAccount: (id, o) =>
      slow().then(() => mutate(o, "seller.accounts.sync", () => {
        requireSeller();
        const a = myAccount(id);
        if (a.state !== "active") throw err.conflict("Сначала войдите в аккаунт");
        syncPurchases(a);
        audit("account.sync", `account:${a.id}`);
        return accountView(a);
      })),
    setAccountEnabled: (id, enabled, o) =>
      mutate(o, "seller.accounts.enable", () => {
        requireSeller();
        const a = myAccount(id);
        if (activeOrderOf(a.id)) throw err.busy();
        if (enabled && a.state === "disabled") a.state = "active";
        else if (!enabled && a.state === "active") a.state = "disabled";
        audit(enabled ? "account.enable" : "account.disable", `account:${a.id}`);
        return accountView(a);
      }),
    deleteAccount: (id, o) =>
      mutate(o, "seller.accounts.delete", () => {
        requireSeller();
        const a = myAccount(id);
        if (activeOrderOf(a.id)) throw err.busy("Аккаунт занят заказом — удалить можно после него");
        world.accounts.delete(a.id);
        audit("account.delete", `account:${a.id}`);
        return { ok: true as const };
      }),
    accountApps: (id, o) =>
      read(o, () => {
        requireSeller();
        const a = myAccount(id);
        return { items: [...a.purchases].sort((x, y) => Number(y.selling) - Number(x.selling) || x.title.localeCompare(y.title, "ru")).map(accountAppView) };
      }),
    updateAccountApp: (id, appStoreId, body, o) =>
      mutate(o, "seller.accounts.app", () => {
        requireSeller();
        const a = myAccount(id);
        const p = a.purchases.find((x) => x.app_store_id === appStoreId);
        if (!p) throw err.notFound("Приложение не найдено в покупках");
        if (body.selling) {
          const price = body.price ?? p.price;
          if (price === null || price === undefined || !Number.isInteger(price) || price < 1 || price > 100_000) throw err.validation("Цена: целое число от 1 до 100 000");
          p.price = price;
          if (!p.catalog_app_id) {
            // Нового приложения нет в каталоге — добавляем.
            const palette = ["#FF6A2B", "#FF3F6C", "#6E2A5A", "#2D7BFF", "#21A038", "#D9A21B"];
            const app: AppRec = { id: newId("app"), title: p.title, bundle_id: p.bundle_id, app_store_id: p.app_store_id, developer: p.developer, category: "utilities", color: palette[p.title.length % palette.length], description: "", min_ios: "15.0", hidden: false };
            world.apps.set(app.id, app);
            p.catalog_app_id = app.id;
          }
        } else if (body.price !== undefined) {
          p.price = body.price;
        }
        p.selling = body.selling;
        audit(body.selling ? "account.app.sell" : "account.app.stop", `account:${a.id}`, p.title);
        return accountAppView(p);
      }),
    orders: (o) =>
      read(o, () => {
        requireSeller();
        return { items: [...world.orders.values()].filter((x) => x.seller_id === DEMO_SELLER && x.status !== "pending_payment").sort((a, b) => b.created_at.localeCompare(a.created_at)).map(sellerOrderView) };
      }),
    twoFa: (o) =>
      read(o, () => {
        requireSeller();
        return {
          items: [...world.twofa.values()]
            .filter((r) => r.status === "waiting" && world.orders.get(r.order_id)?.seller_id === DEMO_SELLER)
            .sort((a, b) => a.created_at.localeCompare(b.created_at))
            .map((r) => twoFaView(r, true)),
        };
      }),
    answerTwoFa: (requestId, code, o) =>
      mutate(o, "seller.2fa", () => {
        requireSeller();
        const r = world.twofa.get(requestId);
        if (!r || world.orders.get(r.order_id)?.seller_id !== DEMO_SELLER) throw err.notFound("Запрос не найден");
        if (!CODE_RE.test(code)) throw err.validation("Код — 6 цифр");
        if (r.status !== "waiting") throw err.conflict(r.status === "expired" ? "Запрос устарел" : "На запрос уже ответили");
        const t = now();
        Object.assign(r, { status: "answered", code, answered_at: iso(t), expires_at: iso(t + 5 * MIN) });
        audit("twofa.answer", `order:${r.order_id}`);
        return twoFaView(r, true);
      }),
    payouts: {
      options: (o) =>
        read(o, (): PayoutOptions => {
          requireSeller();
          return {
            currency: world.currency,
            available: sellerMoney(DEMO_SELLER).available,
            min_amount: PAYOUT_MIN,
            max_pending: PAYOUT_MAX_PENDING,
            sbp_banks: SBP_BANKS,
            sbp_banks_updated_at: SBP_UPDATED_AT,
            crypto_networks: CRYPTO_NETWORKS,
            saved: [...world.saved.values()].filter((r) => r.seller_id === DEMO_SELLER).sort((a, b) => b.last_used_at.localeCompare(a.last_used_at)).map(savedView),
          };
        }),
      list: (o) =>
        read(o, () => {
          requireSeller();
          return { items: [...world.payouts.values()].filter((p) => p.seller_id === DEMO_SELLER).sort((a, b) => b.created_at.localeCompare(a.created_at)).map(payoutView) };
        }),
      create: (body, o) =>
        mutate(o, "seller.payout", () => {
          requireSeller();
          if (!["card", "sbp", "crypto"].includes(body.method)) throw err.validation("Выберите способ");
          if (!Number.isInteger(body.amount) || body.amount <= 0) throw err.validation("Введите целую сумму");
          if (body.amount < PAYOUT_MIN) throw err.validation(`Минимум для вывода — ${PAYOUT_MIN} ${world.currency === "XTR" ? "Stars" : "₽"}`);
          const mine = [...world.payouts.values()].filter((p) => p.seller_id === DEMO_SELLER);
          if (mine.filter((p) => p.status === "pending" || p.status === "processing").length >= PAYOUT_MAX_PENDING) {
            throw new ApiError(409, "too_many_payouts", `Одновременно можно держать не больше ${PAYOUT_MAX_PENDING} заявок`);
          }
          if (body.amount > sellerMoney(DEMO_SELLER).available) throw new ApiError(409, "insufficient_balance", "Недостаточно денег на балансе");
          let secret: PayoutSecret;
          const t = now();
          if (body.saved_destination_id) {
            const r = world.saved.get(body.saved_destination_id);
            if (!r || r.seller_id !== DEMO_SELLER || r.method !== body.method) throw err.notFound("Сохранённые реквизиты не найдены");
            secret = r.secret;
            r.last_used_at = iso(t);
          } else {
            secret = secretFromBody(body);
            if (body.save !== false) {
              const same = [...world.saved.values()].find((r) => r.seller_id === DEMO_SELLER && r.method === body.method && sameSecret(r.secret, secret));
              if (same) same.last_used_at = iso(t);
              else {
                const id = newId("sd");
                world.saved.set(id, { id, seller_id: DEMO_SELLER, method: body.method, secret, last_used_at: iso(t), ...destinationOf(body.method, secret) });
              }
            }
          }
          const rec: PayoutRec = { id: newId("po"), seller_id: DEMO_SELLER, method: body.method, amount: body.amount, status: "pending", secret, created_at: iso(t), ...destinationOf(body.method, secret) };
          world.payouts.set(rec.id, rec);
          audit("payout.create", `payout:${rec.id}`, `${rec.amount} ${world.currency}`);
          return payoutView(rec);
        }),
      cancel: (id, o) =>
        mutate(o, "seller.payout.cancel", () => {
          requireSeller();
          const p = world.payouts.get(id);
          if (!p || p.seller_id !== DEMO_SELLER) throw err.notFound("Заявка не найдена");
          if (p.status !== "pending") throw err.conflict(p.status === "processing" ? "Заявку уже взяли в работу — отменить нельзя" : "Заявка уже закрыта");
          p.status = "cancelled";
          p.processed_at = iso(now());
          audit("payout.cancel", `payout:${p.id}`);
          return payoutView(p);
        }),
      deleteSaved: (id, o) =>
        mutate(o, "seller.payout.saved", () => {
          requireSeller();
          const r = world.saved.get(id);
          if (!r || r.seller_id !== DEMO_SELLER) throw err.notFound("Реквизиты не найдены");
          world.saved.delete(id);
          return { ok: true as const };
        }),
    },
  },

  admin: {
    stats: (o) =>
      read(o, () => {
        requireAdmin();
        const orders = [...world.orders.values()];
        const startToday = new Date();
        startToday.setHours(0, 0, 0, 0);
        const paid = orders.filter((x) => x.paid_at && x.status !== "refunded");
        const revenue_7d: number[] = [];
        for (let i = 6; i >= 0; i--) {
          const from = startToday.getTime() - i * DAY;
          revenue_7d.push(paid.filter((x) => {
            const t = new Date(x.paid_at!).getTime();
            return t >= from && t < from + DAY;
          }).reduce((s, x) => s + x.price, 0));
        }
        const accounts = [...world.accounts.values()];
        const waiting = [...world.payouts.values()].filter((p) => p.status === "pending" || p.status === "processing");
        return {
          currency: world.currency,
          users: world.users.size,
          sellers: [...world.sellers.values()].filter((s) => s.status === "approved").length,
          sellers_pending: [...world.sellers.values()].filter((s) => s.status === "pending").length,
          accounts: accounts.length,
          accounts_busy: accounts.filter((a) => !!activeOrderOf(a.id)).length,
          orders_total: orders.length,
          orders_today: orders.filter((x) => new Date(x.created_at).getTime() >= startToday.getTime()).length,
          disputes_open: orders.filter((x) => x.status === "disputed").length,
          revenue: paid.reduce((s, x) => s + x.price, 0),
          revenue_7d,
          payouts_pending: waiting.length,
          payouts_pending_sum: waiting.reduce((s, p) => s + p.amount, 0),
        } satisfies AdminStats;
      }),
    sellers: (status, o) =>
      read(o, () => {
        requireAdmin();
        return { items: [...world.sellers.values()].filter((s) => s.status !== "none" && (!status || s.status === status)).sort((a, b) => b.submitted_at.localeCompare(a.submitted_at)).map(adminSellerView) };
      }),
    sellerAction: (id, action, note, o) =>
      mutate(o, "admin.seller", () => {
        requireAdmin();
        const s = world.sellers.get(id);
        if (!s || s.status === "none") throw err.notFound("Продавец не найден");
        const allowed: Record<typeof action, SellerStatus[]> = { approve: ["pending", "rejected"], reject: ["pending"], suspend: ["approved"], restore: ["suspended"] };
        if (!allowed[action].includes(s.status)) throw err.conflict("Сейчас это действие недоступно");
        s.status = action === "approve" || action === "restore" ? "approved" : action === "reject" ? "rejected" : "suspended";
        if (action === "approve") s.joined_at = iso(now());
        s.note = note?.trim() || undefined;
        audit(`seller.${action}`, `seller:${s.id}`, s.note);
        return adminSellerView(s);
      }),
    sellerAccounts: (id, o) =>
      read(o, () => {
        requireAdmin();
        if (!world.sellers.has(id)) throw err.notFound("Продавец не найден");
        return { items: [...world.accounts.values()].filter((a) => a.seller_id === id).map(accountView) };
      }),
    apps: (o) =>
      read(o, () => {
        requireAdmin();
        const offers = liveOffers();
        return { items: [...world.apps.values()].map((a) => catalogApp(a, offers, true)).sort((a, b) => a.title.localeCompare(b.title, "ru")) };
      }),
    createApp: (body, o) =>
      mutate(o, "admin.apps.create", () => {
        requireAdmin();
        if (body.title.trim().length < 1 || body.title.length > 60) throw err.validation("Название: до 60 символов");
        if (!/^[A-Za-z0-9.-]{3,155}$/.test(body.bundle_id)) throw err.validation("Идентификатор приложения: com.company.app");
        if (!/^\d{5,12}$/.test(body.app_store_id)) throw err.validation("Номер в App Store — только цифры");
        if (!/^#[0-9A-Fa-f]{6}$/.test(body.color)) throw err.validation("Цвет в формате #RRGGBB");
        if ([...world.apps.values()].some((a) => a.bundle_id === body.bundle_id)) throw err.conflict("Такое приложение уже есть");
        const slug = body.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
        const id = slug && !world.apps.has(slug) ? slug : newId("app");
        const rec: AppRec = { id, ...body, description: "", min_ios: "15.0", hidden: false };
        world.apps.set(id, rec);
        audit("app.create", `app:${id}`);
        return catalogApp(rec, liveOffers(), true);
      }),
    updateApp: (id, patch, o) =>
      mutate(o, "admin.apps.update", () => {
        requireAdmin();
        const rec = world.apps.get(id);
        if (!rec) throw err.notFound("Приложение не найдено");
        if (patch.color !== undefined && !/^#[0-9A-Fa-f]{6}$/.test(patch.color)) throw err.validation("Цвет в формате #RRGGBB");
        Object.assign(rec, patch);
        audit(patch.hidden === true ? "app.hide" : patch.hidden === false ? "app.show" : "app.update", `app:${rec.id}`);
        return catalogApp(rec, liveOffers(), true);
      }),
    orders: (status, o) =>
      read(o, () => {
        requireAdmin();
        return { items: [...world.orders.values()].filter((x) => !status || x.status === status).sort((a, b) => b.created_at.localeCompare(a.created_at)).map(adminOrderView) };
      }),
    refund: (id, note, o) =>
      mutate(o, "admin.refund", () => {
        requireAdmin();
        const ord = world.orders.get(id);
        if (!ord) throw err.notFound("Заказ не найден");
        if (!["paid", "delivered", "disputed", "completed"].includes(ord.status)) throw err.conflict("Вернуть деньги по этому заказу нельзя");
        if (note.trim().length < 3) throw err.validation("Укажите причину возврата");
        ord.status = "refunded";
        audit("order.refund", `order:${ord.id}`, note.trim());
        return adminOrderView(ord);
      }),
    resolve: (id, note, o) =>
      mutate(o, "admin.resolve", () => {
        requireAdmin();
        const ord = world.orders.get(id);
        if (!ord) throw err.notFound("Заказ не найден");
        if (ord.status !== "disputed") throw err.conflict("По заказу нет спора");
        if (note.trim().length < 3) throw err.validation("Опишите решение");
        ord.status = "completed";
        audit("order.resolve", `order:${ord.id}`, note.trim());
        return adminOrderView(ord);
      }),
    users: (query, o) =>
      read(o, () => {
        requireAdmin();
        const q = (query ?? "").trim().toLowerCase().replace(/^@/, "");
        return {
          items: [...world.users.values()]
            .filter((u) => !q || [u.user.first_name, u.user.last_name ?? "", u.user.username ?? "", String(u.user.id)].some((f) => f.toLowerCase().includes(q)))
            .sort((a, b) => b.created_at.localeCompare(a.created_at))
            .map(adminUserView),
        };
      }),
    userAction: (id, action, note, o) =>
      mutate(o, "admin.user", () => {
        requireAdmin();
        const u = world.users.get(id);
        if (!u) throw err.notFound("Пользователь не найден");
        if (id === ME_ID) throw err.conflict("Себя заблокировать нельзя");
        u.banned = action === "ban";
        audit(`user.${action}`, `user:${id}`, note?.trim() || undefined);
        return adminUserView(u);
      }),
    audit: (limit = 100, o) =>
      read(o, () => {
        requireAdmin();
        return { items: world.audit.slice(0, Math.max(1, Math.min(500, limit))) };
      }),
    payouts: {
      list: (status, o) =>
        read(o, () => {
          requireAdmin();
          return {
            items: [...world.payouts.values()]
              .filter((p) => (status ? p.status === status : p.status !== "cancelled"))
              .sort((a, b) => b.created_at.localeCompare(a.created_at))
              .map(adminPayoutView),
          };
        }),
      // Полные реквизиты: без кэша идемпотентности (ответ нигде не сохраняется), каждое открытие — в журнал.
      details: async (id, o) => {
        await latency(o?.signal);
        if (world.users.get(ME_ID)!.banned) throw err.banned();
        requireAdmin();
        const p = adminPayout(id);
        audit("payout.details", `payout:${p.id}`);
        return { payout_id: p.id, method: p.method, ...p.secret };
      },
      take: (id, o) =>
        mutate(o, "admin.payout.take", () => {
          requireAdmin();
          const p = adminPayout(id);
          if (p.status !== "pending") throw err.conflict(p.status === "processing" ? "Заявку уже взяли в работу" : "Заявка уже закрыта");
          p.status = "processing";
          audit("payout.take", `payout:${p.id}`);
          return adminPayoutView(p);
        }),
      paid: (id, body, o) =>
        mutate(o, "admin.payout.paid", () => {
          requireAdmin();
          const p = adminPayout(id);
          if (p.status !== "pending" && p.status !== "processing") throw err.conflict("Заявка уже закрыта");
          const tx = body.tx_ref?.trim() ?? "";
          const note = body.note?.trim() ?? "";
          if (tx.length > 200) throw err.validation("Номер операции — не больше 200 символов");
          if (note.length > 300) throw err.validation("Комментарий — не больше 300 символов");
          Object.assign(p, { status: "paid", processed_at: iso(now()), tx_ref: tx || undefined, note: note || undefined });
          audit("payout.paid", `payout:${p.id}`, `${p.amount} ${world.currency}`);
          return adminPayoutView(p);
        }),
      reject: (id, note, o) =>
        mutate(o, "admin.payout.reject", () => {
          requireAdmin();
          const p = adminPayout(id);
          const n = note.trim();
          if (n.length < 3 || n.length > 300) throw err.validation("Причина — от 3 до 300 символов");
          if (p.status !== "pending" && p.status !== "processing") throw err.conflict("Заявка уже закрыта");
          Object.assign(p, { status: "rejected", processed_at: iso(now()), note: n });
          audit("payout.reject", `payout:${p.id}`, n);
          return adminPayoutView(p);
        }),
    },
  },
};

function mockApiMeSync(): Me {
  const s = demoSeller();
  const u = world.users.get(ME_ID)!;
  const roles: Role[] = ["buyer"];
  if (s.status === "approved") roles.push("seller");
  if (isAdmin()) roles.push("admin");
  return { user: u.user, roles, banned: u.banned, seller_status: s.status, seller_id: s.status === "none" ? undefined : s.id, currency: world.currency, device: u.device, bot_username: BOT };
}
