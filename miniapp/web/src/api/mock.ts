// Полноценный мок API в памяти: та же форма, что у httpApi, правдоподобные данные,
// задержки 250–600 мс и машина состояний заказа из CONTRACT.md.
//
//   pending_payment ─(оплата)→ paid ─(reveal)→ delivered ─(confirm)→ completed
//         └─(30 мин)→ expired      └──────(dispute)──────┴→ disputed ─(админ)→ refunded | completed
//
// Роль демо-пользователя переключается через mockControl.setPersona() (плашка «Демо»).

import { registerMockInvoiceHandler } from "../lib/telegram";
import { ApiError, type Api, type MutateOptions, type ReadOptions } from "./client";
import type {
  AdminOrder,
  AdminSeller,
  AdminUser,
  AppDetail,
  AuditEntry,
  CatalogApp,
  Category,
  Credentials,
  Me,
  Order,
  OrderStatus,
  Role,
  SellerOffer,
  SellerOrder,
  SellerPublic,
  SellerStatus,
  TwoFaRequest,
  User,
} from "./types";

// ───────────────────────── Персоны ─────────────────────────

export type Persona = "buyer" | "seller" | "seller-pending" | "admin" | "banned";

export const PERSONAS: { id: Persona; label: string; hint: string }[] = [
  { id: "buyer", label: "Покупатель", hint: "Каталог, покупки, свои заказы" },
  { id: "seller", label: "Продавец", hint: "Одобренный продавец: предложения, 2FA, баланс" },
  { id: "seller-pending", label: "Заявка на проверке", hint: "Подал заявку, ждёт админа" },
  { id: "admin", label: "Администратор", hint: "Всё сразу: модерация, споры, журнал" },
  { id: "banned", label: "Заблокирован", hint: "Экран блокировки" },
];

// ───────────────────────── Утилиты ─────────────────────────

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const COMMISSION = 10;

const now = () => Date.now();
const iso = (t: number) => new Date(t).toISOString();
const ago = (ms: number) => iso(now() - ms);

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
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
const clone = <T,>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));

// Детерминированный ГПСЧ — данные одинаковые при каждом запуске.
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
  notFound: (what = "Не найдено") => new ApiError(404, "not_found", what),
  forbidden: () => new ApiError(403, "forbidden", "Недостаточно прав"),
  banned: () => new ApiError(403, "banned", "Доступ к Маркету ограничен администратором"),
  conflict: (m: string) => new ApiError(409, "conflict", m),
  validation: (m: string) => new ApiError(422, "validation", m),
  rate: (m: string, s: number) => new ApiError(429, "rate_limited", m, s),
};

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

interface AppRec extends Omit<CatalogApp, "offers_count" | "min_price_stars" | "best_rating" | "total_sales"> {
  description: string;
  min_ios: string;
  hidden: boolean;
}

interface OfferRec {
  id: string;
  app_id: string;
  seller_id: string;
  price_stars: number;
  storefront: string;
  apple_id: string;
  apple_password: string;
  slots: number;
  sold: number;
  active: boolean;
  created_at: string;
}

interface OrderRec {
  id: string;
  buyer_id: number;
  offer_id: string;
  app_id: string;
  seller_id: string;
  price_stars: number;
  storefront: string;
  status: OrderStatus;
  created_at: string;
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

interface UserRec {
  user: User;
  banned: boolean;
  created_at: string;
}

// ───────────────────────── Начальные данные ─────────────────────────

const ME_ID = 700100;
const DEMO_SELLER = "s_demo";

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
  const s = (
    id: string,
    display_name: string,
    status: SellerStatus,
    rating: number,
    sales: number,
    verified: boolean,
    joinedDaysAgo: number,
    about: string,
    contact: string,
    note?: string,
  ): SellerRec => ({
    id,
    user: id === DEMO_SELLER ? ME : SELLER_USERS[id],
    status,
    display_name,
    about,
    contact,
    rating,
    sales,
    verified,
    joined_at: ago(joinedDaysAgo * DAY),
    submitted_at: ago(joinedDaysAgo * DAY + 2 * HOUR),
    note,
  });
  return [
    s("s_appbank", "AppBank", "approved", 4.9, 3420, true, 420, "Банковские и соцприложения, отвечаю на 2FA за минуту.", "@appbank_store"),
    s("s_istore", "iStore TR", "approved", 4.7, 1180, false, 260, "Турецкие Apple ID, медиа и утилиты.", "@istore_tr"),
    s("s_fast", "FastInstall", "approved", 4.8, 940, true, 190, "Быстро и аккуратно. Работаю с 9 до 23 МСК.", "@fastinstall"),
    s("s_safe", "SafeInstall", "approved", 4.6, 1610, false, 330, "Только проверенные аккаунты, без семейного доступа.", "@safeinstall"),
    s("s_usa", "US Apps", "approved", 4.5, 210, false, 75, "Американская витрина: VPN-утилиты, сервисы.", "@usapps"),
    s(DEMO_SELLER, "Сочные приложения", "none", 4.8, 64, false, 21, "Выдаю данные сразу после оплаты, код 2FA — до 2 минут.", "@alina_m"),
    s("s_pear", "Pear Store", "pending", 0, 0, false, 1, "Есть 3 аккаунта с банковскими приложениями, хочу продавать установки.", "@pear_store"),
    s("s_masha", "Маша Апп", "pending", 0, 0, false, 0.2, "Помогаю родственникам ставить банки уже год, теперь хочу официально.", "@masha_apps"),
    s("s_old", "Old Market", "suspended", 3.9, 88, false, 300, "Старые версии приложений.", "@oldmarket", "Три спора подряд за неделю"),
    s("s_spam", "Fast$$$ Apps", "rejected", 0, 0, false, 9, "Дёшево, быстро, любые приложения!!!", "@fast_money_apps", "Подозрение на перепродажу краденых Apple ID"),
  ];
}

function seedApps(): AppRec[] {
  const a = (
    id: string,
    title: string,
    bundle_id: string,
    app_store_id: string,
    developer: string,
    category: Category,
    color: string,
    description: string,
    hidden = false,
  ): AppRec => ({ id, title, bundle_id, app_store_id, developer, category, color, description, min_ios: "15.0", hidden });
  return [
    a("vk", "ВКонтакте", "com.vk.vkclient", "564177498", "VK", "social", "#0077FF", "Социальная сеть: друзья, сообщества, клипы, музыка и мессенджер в одном приложении."),
    a("vk-video", "VK Видео", "com.vk.vkvideo", "1446471760", "VK", "media", "#0077FF", "Фильмы, сериалы, шоу и прямые трансляции. Смотрите без рекламы с подпиской."),
    a("tbank", "Т-Банк", "com.tcsbank.ib", "488573820", "Tbank", "finance", "#FFDD2D", "Карты, переводы по номеру телефона, инвестиции и кешбэк — без визита в отделение."),
    a("sber", "СберБанк Онлайн", "ru.sberbankmobile", "492224193", "Sberbank", "finance", "#21A038", "Платежи, переводы, вклады и кредиты. Вход по отпечатку или Face ID."),
    a("alfa", "Альфа-Банк", "ru.alfabank.mobile.iphone", "1453826808", "Alfa-Bank", "finance", "#EF3124", "Счета и карты Альфа-Банка, переводы и оплата услуг."),
    a("vtb", "ВТБ Онлайн", "ru.vtb24.mobilebanking", "1466457427", "VTB", "finance", "#0A2973", "Банк в телефоне: переводы через СБП, платежи, вклады и инвестиции."),
    a("happ", "Happ - Proxy Utility", "com.happproxy", "6504287215", "Happ", "utilities", "#5B6CF0", "Удобный клиент прокси с поддержкой подписок и правил маршрутизации."),
    a("max", "MAX", "ru.oneme.app", "6480873435", "VK", "messenger", "#2D7BFF", "Мессенджер: чаты, звонки, каналы и мини-приложения."),
    a("vk-music", "VK Музыка", "com.uma.musicvk", "1534578419", "VK", "media", "#FF3347", "Миллионы треков, подкасты и аудиокниги. Офлайн-прослушивание."),
    a("gosuslugi", "Госуслуги", "ru.rostelecom.gosuslugi", "1003373542", "Минцифры", "utilities", "#0D4CD3", "Документы, штрафы, налоги и запись к врачу в одном приложении."),
    a("ozon-bank", "Ozon Банк", "ru.ozon.fintech.finance", "1574474311", "Ozon", "finance", "#005BFF", "Карта Ozon Банка, кешбэк баллами и переводы."),
    a("tanks", "Tanks Blitz", "com.lesta.tanksblitz", "1621497036", "Lesta Games", "games", "#D9A21B", "Танковые бои 7 на 7 в реальном времени.", false),
    a("old-client", "Старый клиент", "com.example.oldclient", "1000000001", "Example", "social", "#7A5C6B", "Скрытое приложение — видно только в админке.", true),
  ];
}

function seedOffers(): OfferRec[] {
  const list: OfferRec[] = [];
  const o = (app_id: string, seller_id: string, price: number, storefront: string, slots: number, sold: number, active = true) => {
    const id = `of_${app_id}_${seller_id.slice(2)}`;
    list.push({
      id,
      app_id,
      seller_id,
      price_stars: price,
      storefront,
      apple_id: `${seller_id.slice(2)}.${app_id.replace(/-/g, "")}@icloud.com`,
      apple_password: "Tg7#kLm2pQ!" + app_id.length,
      slots,
      sold,
      active,
      created_at: ago((10 + list.length * 3) * DAY),
    });
  };
  o("vk", "s_appbank", 99, "RU", 60, 41);
  o("vk", "s_istore", 85, "TR", 30, 12);
  o("vk", "s_fast", 129, "RU", 20, 7);
  o("vk-video", "s_appbank", 99, "RU", 40, 18);
  o("tbank", "s_appbank", 135, "RU", 80, 64);
  o("tbank", "s_safe", 119, "RU", 50, 33);
  o("sber", "s_appbank", 135, "RU", 80, 58);
  o("sber", "s_safe", 125, "RU", 40, 21);
  o("sber", "s_usa", 149, "US", 10, 3);
  o("alfa", "s_appbank", 135, "RU", 50, 30);
  o("alfa", "s_fast", 139, "RU", 25, 9);
  o("vtb", "s_safe", 119, "RU", 30, 14);
  o("happ", "s_appbank", 65, "RU", 40, 22);
  o("happ", "s_istore", 59, "TR", 30, 11);
  o("happ", "s_usa", 49, "US", 30, 6);
  o("max", "s_appbank", 85, "RU", 30, 9);
  o("max", "s_fast", 79, "RU", 20, 5);
  o("vk-music", "s_istore", 79, "TR", 25, 10);
  o("gosuslugi", "s_safe", 109, "RU", 30, 16);
  o("ozon-bank", "s_fast", 115, "RU", 20, 6);
  o("tanks", "s_usa", 69, "US", 15, 4);
  // Предложения демо-продавца (видны в каталоге, только когда он одобрен).
  o("vk", DEMO_SELLER, 109, "RU", 20, 9);
  o("tbank", DEMO_SELLER, 129, "RU", 15, 6);
  o("happ", DEMO_SELLER, 62, "RU", 25, 14);
  o("max", DEMO_SELLER, 89, "RU", 10, 10, false);
  return list;
}

// ───────────────────────── Состояние ─────────────────────────

interface World {
  persona: Persona;
  users: Map<number, UserRec>;
  sellers: Map<string, SellerRec>;
  apps: Map<string, AppRec>;
  offers: Map<string, OfferRec>;
  orders: Map<string, OrderRec>;
  twofa: Map<string, TwoFaRec>;
  audit: AuditEntry[];
  idem: Map<string, unknown>;
  auditSeq: number;
}

function createWorld(persona: Persona): World {
  const w: World = {
    persona,
    users: new Map(),
    sellers: new Map(),
    apps: new Map(),
    offers: new Map(),
    orders: new Map(),
    twofa: new Map(),
    audit: [],
    idem: new Map(),
    auditSeq: 1,
  };
  const addUser = (u: User, daysAgo: number, banned = false) =>
    w.users.set(u.id, { user: u, banned, created_at: ago(daysAgo * DAY) });
  addUser(ME, 45);
  PEOPLE.forEach((p, i) => addUser(p, 5 + i * 9, p.id === 510209));
  Object.values(SELLER_USERS).forEach((u, i) => addUser(u, 100 + i * 30));

  seedSellers().forEach((s) => w.sellers.set(s.id, s));
  seedApps().forEach((a) => w.apps.set(a.id, a));
  seedOffers().forEach((o) => w.offers.set(o.id, o));

  // — Заказы демо-покупателя —
  const order = (
    id: string,
    offer_id: string,
    buyer_id: number,
    status: OrderStatus,
    createdAgo: number,
    extra: Partial<OrderRec> = {},
  ): OrderRec => {
    const of = w.offers.get(offer_id)!;
    const created = now() - createdAgo;
    const paidStatuses: OrderStatus[] = ["paid", "delivered", "completed", "disputed", "refunded"];
    const paidAt = paidStatuses.includes(status) ? created + 2 * MIN : undefined;
    const rec: OrderRec = {
      id,
      buyer_id,
      offer_id,
      app_id: of.app_id,
      seller_id: of.seller_id,
      price_stars: of.price_stars,
      storefront: of.storefront,
      status,
      created_at: iso(created),
      paid_at: paidAt ? iso(paidAt) : undefined,
      access_until: paidAt ? iso(paidAt + DAY) : undefined,
      revealed: ["delivered", "completed", "disputed", "refunded"].includes(status),
      twofa_count: 0,
      ...extra,
    };
    w.orders.set(id, rec);
    return rec;
  };

  order("o_7f3k2a", "of_tbank_appbank", ME_ID, "pending_payment", 6 * MIN);
  order("o_9d2m4c", "of_sber_safe", ME_ID, "paid", 14 * MIN);
  const delivered = order("o_4b8x1q", "of_vk_appbank", ME_ID, "delivered", 2 * HOUR, { twofa_count: 1 });
  order("o_2h6n9r", "of_happ_istore", ME_ID, "completed", 3 * DAY, { twofa_count: 1 });
  order("o_8c1v5t", "of_vk-music_istore", ME_ID, "completed", 12 * DAY);
  order("o_5j7p3w", "of_alfa_fast", ME_ID, "disputed", 1 * DAY, {
    twofa_count: 3,
    dispute_reason: "Код 2FA так и не пришёл: продавец не отвечает больше часа.",
  });
  order("o_1z4e8y", "of_vtb_safe", ME_ID, "refunded", 20 * DAY, { dispute_reason: "Аккаунт оказался заблокирован Apple." });
  order("o_6g2s7u", "of_max_fast", ME_ID, "expired", 2 * DAY);

  // Код 2FA, полученный 40 секунд назад — чтобы сразу показать OtpCode.
  w.twofa.set("tf_seed_1", {
    id: "tf_seed_1",
    order_id: delivered.id,
    status: "answered",
    created_at: ago(70_000),
    answered_at: ago(40_000),
    expires_at: iso(now() - 40_000 + 5 * MIN),
    code: "482915",
  });

  // — Продажи демо-продавца и общий поток заказов —
  const r = rng(42);
  const pick = <T,>(arr: T[]) => arr[Math.floor(r() * arr.length)];
  const demoOffers = [...w.offers.values()].filter((o) => o.seller_id === DEMO_SELLER);
  const otherOffers = [...w.offers.values()].filter((o) => o.seller_id !== DEMO_SELLER);
  const statusPool: OrderStatus[] = ["completed", "completed", "completed", "completed", "delivered", "paid", "expired", "refunded", "disputed"];

  for (let i = 0; i < 16; i++) {
    const status: OrderStatus = i < 2 ? "paid" : i === 2 ? "delivered" : pick(statusPool);
    const createdAgo = i < 3 ? (i + 1) * 9 * MIN : Math.floor(r() * 7 * DAY);
    order(`o_s${i.toString(36)}${Math.floor(r() * 1e6).toString(36)}`, pick(demoOffers).id, pick(PEOPLE).id, status, createdAgo, {
      dispute_reason: status === "disputed" ? "Пароль не подходит, Apple просит сбросить." : undefined,
    });
  }
  for (let i = 0; i < 34; i++) {
    const status = pick(statusPool);
    order(`o_a${i.toString(36)}${Math.floor(r() * 1e6).toString(36)}`, pick(otherOffers).id, pick(PEOPLE).id, status, Math.floor(r() * 9 * DAY) + 20 * MIN, {
      dispute_reason: status === "disputed" ? pick(["Код не пришёл вовремя.", "Приложение не скачивается: «Недоступно в вашей стране».", "Продавец сменил пароль после выдачи."]) : undefined,
    });
  }

  // Ожидающие запросы 2FA к демо-продавцу (от первых двух свежих продаж).
  const fresh = [...w.orders.values()].filter((o) => o.seller_id === DEMO_SELLER && (o.status === "paid" || o.status === "delivered"));
  fresh.slice(0, 2).forEach((o, i) => {
    o.status = "delivered";
    o.revealed = true;
    o.twofa_count = 1;
    const created = now() - (i + 1) * 50_000;
    w.twofa.set(`tf_wait_${i}`, {
      id: `tf_wait_${i}`,
      order_id: o.id,
      status: "waiting",
      created_at: iso(created),
      expires_at: iso(created + 5 * MIN),
    });
  });

  // — Журнал —
  const seedAudit: [number, number, string, string, string, string?][] = [
    [3 * MIN, ME_ID, "Алина Морозова", "order.reveal", "order:o_4b8x1q", "Раскрыты данные Apple ID"],
    [40 * MIN, 0, "Система", "order.expire", "order:o_6g2s7u", "Счёт не оплачен 30 минут"],
    [2 * HOUR, 420001, "AppBank", "twofa.answer", "order:o_4b8x1q"],
    [5 * HOUR, 1, "Админ", "seller.approve", "seller:s_fast", "Документы в порядке"],
    [9 * HOUR, 1, "Админ", "order.refund", "order:o_1z4e8y", "Аккаунт заблокирован Apple"],
    [1 * DAY, ME_ID, "Алина Морозова", "order.dispute", "order:o_5j7p3w"],
    [1 * DAY + HOUR, 1, "Админ", "user.ban", "user:510209", "Массовые споры без оснований"],
    [2 * DAY, 1, "Админ", "seller.suspend", "seller:s_old", "Три спора подряд за неделю"],
    [3 * DAY, 1, "Админ", "app.create", "app:ozon-bank"],
    [4 * DAY, 1, "Админ", "app.hide", "app:old-client"],
    [6 * DAY, 1, "Админ", "seller.reject", "seller:s_spam", "Подозрение на краденые Apple ID"],
    [8 * DAY, 420004, "SafeInstall", "offer.create", "offer:of_gosuslugi_safe"],
  ];
  seedAudit.reverse().forEach(([t, actor, label, action, target, details]) => {
    w.audit.unshift({ id: w.auditSeq++, at: ago(t), actor_id: actor, actor_label: label, action, target, details });
  });

  applyPersona(w, persona);
  return w;
}

function applyPersona(w: World, persona: Persona) {
  w.persona = persona;
  const demo = w.sellers.get(DEMO_SELLER)!;
  demo.status = persona === "seller" || persona === "admin" ? "approved" : persona === "seller-pending" ? "pending" : "none";
  if (demo.status === "pending") demo.submitted_at = ago(3 * HOUR);
  w.users.get(ME_ID)!.banned = persona === "banned";
}

// ───────────────────────── Управление демо ─────────────────────────

const PERSONA_KEY = "sm.persona";

function loadPersona(): Persona {
  try {
    const v = localStorage.getItem(PERSONA_KEY);
    if (v && PERSONAS.some((p) => p.id === v)) return v as Persona;
  } catch {
    /* storage недоступен */
  }
  return "buyer";
}

let world = createWorld(loadPersona());
const personaListeners = new Set<(p: Persona) => void>();

export const mockControl = {
  get persona(): Persona {
    return world.persona;
  },
  setPersona(p: Persona) {
    applyPersona(world, p);
    try {
      localStorage.setItem(PERSONA_KEY, p);
    } catch {
      /* ignore */
    }
    personaListeners.forEach((cb) => cb(p));
  },
  /** Сбросить все демо-данные (заказы, предложения, журнал) к исходным. */
  reset() {
    world = createWorld(world.persona);
    personaListeners.forEach((cb) => cb(world.persona));
  },
  subscribe(cb: (p: Persona) => void): () => void {
    personaListeners.add(cb);
    return () => personaListeners.delete(cb);
  },
};

// ───────────────────────── Проекции ─────────────────────────

function sellerPublic(s: SellerRec): SellerPublic {
  return { id: s.id, display_name: s.display_name, rating: s.rating, sales: s.sales, joined_at: s.joined_at, verified: s.verified };
}

function offerVisible(o: OfferRec): boolean {
  const s = world.sellers.get(o.seller_id);
  return !!s && s.status === "approved" && o.active && o.slots - o.sold > 0;
}

function catalogApp(a: AppRec, admin = false): CatalogApp {
  const offers = [...world.offers.values()].filter((o) => o.app_id === a.id && offerVisible(o));
  const sellers = offers.map((o) => world.sellers.get(o.seller_id)!);
  const base: CatalogApp = {
    id: a.id,
    title: a.title,
    bundle_id: a.bundle_id,
    app_store_id: a.app_store_id,
    developer: a.developer,
    category: a.category,
    color: a.color,
    icon_url: a.icon_url,
    offers_count: offers.length,
    min_price_stars: offers.length ? Math.min(...offers.map((o) => o.price_stars)) : null,
    best_rating: sellers.length ? Math.max(...sellers.map((s) => s.rating)) : null,
    total_sales: [...world.offers.values()].filter((o) => o.app_id === a.id).reduce((sum, o) => sum + o.sold, 0),
  };
  if (admin) base.hidden = a.hidden;
  return base;
}

function buyerLabel(id: number): string {
  return "Покупатель #" + ((id * 2654435761) >>> 0).toString(16).slice(0, 4);
}

function sweep() {
  const t = now();
  for (const o of world.orders.values()) {
    if (o.status === "pending_payment" && t - new Date(o.created_at).getTime() > 30 * MIN) o.status = "expired";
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
  const s = world.sellers.get(o.seller_id)!;
  return {
    id: o.id,
    status: o.status,
    app: { id: a.id, title: a.title, app_store_id: a.app_store_id, bundle_id: a.bundle_id, color: a.color, icon_url: a.icon_url, developer: a.developer },
    seller: sellerPublic(s),
    price_stars: o.price_stars,
    storefront: o.storefront,
    created_at: o.created_at,
    paid_at: o.paid_at,
    access_until: o.access_until,
    revealed: o.revealed,
    twofa_requests_left: Math.max(0, 5 - o.twofa_count),
    dispute_reason: o.dispute_reason,
  };
}

function sellerOrderView(o: OrderRec): SellerOrder {
  const a = world.apps.get(o.app_id)!;
  return {
    id: o.id,
    status: o.status,
    app_title: a.title,
    app_color: a.color,
    price_stars: o.price_stars,
    buyer_label: buyerLabel(o.buyer_id),
    created_at: o.created_at,
    paid_at: o.paid_at,
  };
}

function adminOrderView(o: OrderRec): AdminOrder {
  const a = world.apps.get(o.app_id)!;
  const s = world.sellers.get(o.seller_id)!;
  return {
    id: o.id,
    status: o.status,
    app_title: a.title,
    app_color: a.color,
    seller_name: s.display_name,
    buyer: world.users.get(o.buyer_id)?.user ?? { id: o.buyer_id, first_name: "Пользователь" },
    price_stars: o.price_stars,
    created_at: o.created_at,
    paid_at: o.paid_at,
    dispute_reason: o.dispute_reason,
  };
}

function sellerOfferView(o: OfferRec): SellerOffer {
  const a = world.apps.get(o.app_id)!;
  const [local, domain] = o.apple_id.split("@");
  return {
    id: o.id,
    app: { id: a.id, title: a.title, color: a.color, icon_url: a.icon_url, developer: a.developer },
    price_stars: o.price_stars,
    storefront: o.storefront,
    apple_id_masked: `${local.slice(0, 2)}***@${domain ?? "icloud.com"}`,
    slots: o.slots,
    slots_left: Math.max(0, o.slots - o.sold),
    active: o.active,
    sales: o.sold,
    created_at: o.created_at,
  };
}

function adminSellerView(s: SellerRec): AdminSeller {
  return {
    id: s.id,
    user: s.user,
    status: s.status,
    display_name: s.display_name,
    about: s.about,
    contact: s.contact,
    rating: s.rating,
    sales: s.sales,
    offers: [...world.offers.values()].filter((o) => o.seller_id === s.id).length,
    submitted_at: s.submitted_at,
    note: s.note,
  };
}

function adminUserView(u: UserRec): AdminUser {
  const orders = [...world.orders.values()].filter((o) => o.buyer_id === u.user.id);
  const spent = orders.filter((o) => ["paid", "delivered", "completed", "disputed"].includes(o.status)).reduce((s, o) => s + o.price_stars, 0);
  const roles: Role[] = ["buyer"];
  const seller = [...world.sellers.values()].find((s) => s.user.id === u.user.id);
  if (seller?.status === "approved") roles.push("seller");
  if (u.user.id === ME_ID && world.persona === "admin") roles.push("admin");
  return { user: u.user, roles, banned: u.banned, orders: orders.length, spent_stars: spent, created_at: u.created_at };
}

function twoFaView(r: TwoFaRec, forSeller = false): TwoFaRequest {
  const v: TwoFaRequest = {
    id: r.id,
    order_id: r.order_id,
    status: r.status,
    created_at: r.created_at,
    answered_at: r.answered_at,
    expires_at: r.expires_at,
  };
  if (forSeller) {
    const o = world.orders.get(r.order_id)!;
    v.app_title = world.apps.get(o.app_id)?.title;
    v.buyer_label = buyerLabel(o.buyer_id);
  } else if (r.status === "answered" && r.code) {
    v.code = r.code;
  }
  return v;
}

function audit(action: string, target: string, details?: string) {
  const me = world.users.get(ME_ID)!.user;
  world.audit.unshift({
    id: world.auditSeq++,
    at: iso(now()),
    actor_id: ME_ID,
    actor_label: [me.first_name, me.last_name].filter(Boolean).join(" "),
    action,
    target,
    details,
  });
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

async function mutate<T>(o: MutateOptions | undefined, scope: string, fn: () => T): Promise<T> {
  await latency(o?.signal);
  if (world.users.get(ME_ID)!.banned) throw err.banned();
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

function withinAccess(o: OrderRec): boolean {
  return !!o.access_until && now() < new Date(o.access_until).getTime();
}

function markPaid(o: OrderRec) {
  if (o.status !== "pending_payment") return;
  const t = now();
  o.status = "paid";
  o.paid_at = iso(t);
  o.access_until = iso(t + DAY);
  const offer = world.offers.get(o.offer_id);
  if (offer) offer.sold += 1;
  const s = world.sellers.get(o.seller_id);
  if (s) s.sales += 1;
  world.audit.unshift({ id: world.auditSeq++, at: iso(t), actor_id: 0, actor_label: "Telegram", action: "order.paid", target: `order:${o.id}`, details: `${o.price_stars} XTR` });
}

// Мок оплаты: имитируем окно Telegram Stars и успешный successful_payment.
registerMockInvoiceHandler(async (link) => {
  await sleep(1100);
  const id = link.split("/").pop() ?? "";
  const o = world.orders.get(id);
  if (!o) return "failed";
  markPaid(o);
  return "paid";
});

function sellerDashboardData() {
  const s = demoSeller();
  const orders = [...world.orders.values()].filter((o) => o.seller_id === s.id);
  const k = (100 - COMMISSION) / 100;
  const balance = orders.filter((o) => o.status === "completed").reduce((sum, o) => sum + Math.floor(o.price_stars * k), 0);
  const pending = orders.filter((o) => ["paid", "delivered", "disputed"].includes(o.status)).reduce((sum, o) => sum + o.price_stars, 0);
  const startToday = new Date();
  startToday.setHours(0, 0, 0, 0);
  const sold = orders.filter((o) => o.paid_at);
  const days: number[] = [];
  for (let i = 6; i >= 0; i--) {
    const from = startToday.getTime() - i * DAY;
    days.push(sold.filter((o) => {
      const t = new Date(o.paid_at!).getTime();
      return t >= from && t < from + DAY;
    }).length);
  }
  const pending2fa = [...world.twofa.values()].filter((r) => r.status === "waiting" && world.orders.get(r.order_id)?.seller_id === s.id).length;
  return {
    seller: sellerPublic(s),
    balance_stars: balance,
    pending_stars: pending,
    commission_percent: COMMISSION,
    sales_today: days[6],
    sales_7d: days,
    pending_2fa: pending2fa,
    active_offers: [...world.offers.values()].filter((o) => o.seller_id === s.id && o.active).length,
  };
}

const STOREFRONT_RE = /^[A-Z]{2}$/;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i;

// ───────────────────────── Реализация Api ─────────────────────────

export const mockApi: Api = {
  me: (o) =>
    read(
      o,
      (): Me => {
        const s = demoSeller();
        const roles: Role[] = ["buyer"];
        if (s.status === "approved") roles.push("seller");
        if (isAdmin()) roles.push("admin");
        return {
          user: world.users.get(ME_ID)!.user,
          roles,
          banned: world.users.get(ME_ID)!.banned,
          seller_status: s.status,
          seller_id: s.status === "none" ? undefined : s.id,
        };
      },
      true,
    ),

  catalog: {
    list: (q = {}, o) =>
      read(o, () => {
        const query = (q.query ?? "").trim().toLowerCase();
        const visible = [...world.apps.values()].filter((a) => !a.hidden).map((a) => catalogApp(a)).filter((a) => a.offers_count > 0);
        const counts = new Map<Category, number>();
        visible.forEach((a) => counts.set(a.category, (counts.get(a.category) ?? 0) + 1));
        let items = visible.filter((a) => {
          if (q.category && q.category !== "all" && a.category !== q.category) return false;
          if (!query) return true;
          return [a.title, a.developer, a.bundle_id, a.app_store_id].some((f) => f.toLowerCase().includes(query));
        });
        switch (q.sort) {
          case "price_asc":
            items = items.sort((a, b) => (a.min_price_stars ?? 0) - (b.min_price_stars ?? 0));
            break;
          case "price_desc":
            items = items.sort((a, b) => (b.min_price_stars ?? 0) - (a.min_price_stars ?? 0));
            break;
          case "rating":
            items = items.sort((a, b) => (b.best_rating ?? 0) - (a.best_rating ?? 0));
            break;
          default:
            items = items.sort((a, b) => b.total_sales - a.total_sales);
        }
        const labels: Record<Category, string> = { social: "Соцсети", messenger: "Мессенджеры", finance: "Финансы", media: "Медиа", utilities: "Утилиты", games: "Игры" };
        const categories = [
          { id: "all" as const, label: "Все", count: visible.length },
          ...(Object.keys(labels) as Category[]).filter((c) => counts.has(c)).map((c) => ({ id: c, label: labels[c], count: counts.get(c)! })),
        ];
        return { items, categories };
      }),
    app: (appId, o) =>
      read(o, (): AppDetail => {
        const a = world.apps.get(appId);
        if (!a || a.hidden) throw err.notFound("Приложение не найдено");
        const offers = [...world.offers.values()]
          .filter((of) => of.app_id === a.id && offerVisible(of))
          .sort((x, y) => x.price_stars - y.price_stars)
          .map((of) => ({
            id: of.id,
            app_id: of.app_id,
            seller: sellerPublic(world.sellers.get(of.seller_id)!),
            price_stars: of.price_stars,
            storefront: of.storefront,
            slots_left: of.slots - of.sold,
          }));
        return { ...catalogApp(a), description: a.description, min_ios: a.min_ios, offers };
      }),
  },

  orders: {
    create: (offerId, o) =>
      mutate(o, "orders.create", () => {
        const of = world.offers.get(offerId);
        if (!of || !offerVisible(of)) throw err.notFound("Предложение больше недоступно");
        if (of.seller_id === DEMO_SELLER) throw err.conflict("Нельзя купить собственное предложение");
        const id = newId("o");
        const rec: OrderRec = {
          id,
          buyer_id: ME_ID,
          offer_id: of.id,
          app_id: of.app_id,
          seller_id: of.seller_id,
          price_stars: of.price_stars,
          storefront: of.storefront,
          status: "pending_payment",
          created_at: iso(now()),
          revealed: false,
          twofa_count: 0,
        };
        world.orders.set(id, rec);
        return { order: orderView(rec), invoice_link: `mock://invoice/${id}` };
      }),
    list: (o) =>
      read(o, () => ({
        items: [...world.orders.values()]
          .filter((x) => x.buyer_id === ME_ID)
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .map(orderView),
      })),
    get: (id, o) => read(o, () => orderView(myOrder(id))),
    reveal: (id, o) =>
      mutate(o, "orders.reveal", (): Credentials => {
        const ord = myOrder(id);
        if (ord.status !== "paid" && ord.status !== "delivered") throw err.conflict("Данные доступны только оплаченному заказу");
        if (!withinAccess(ord)) throw err.conflict("Окно доступа к данным закрыто");
        const of = world.offers.get(ord.offer_id)!;
        ord.revealed = true;
        if (ord.status === "paid") ord.status = "delivered";
        audit("order.reveal", `order:${ord.id}`, "Раскрыты данные Apple ID");
        return { order_id: ord.id, apple_id: of.apple_id, password: of.apple_password, storefront: of.storefront, access_until: ord.access_until! };
      }),
    requestTwoFa: (id, o) =>
      mutate(o, "orders.2fa", (): TwoFaRequest => {
        const ord = myOrder(id);
        if (ord.status !== "paid" && ord.status !== "delivered") throw err.conflict("Код можно запросить только для оплаченного заказа");
        if (!withinAccess(ord)) throw err.conflict("Окно доступа закрыто");
        if (ord.twofa_count >= 5) throw err.rate("Лимит запросов кода исчерпан (5 на заказ)", 0);
        if (ord.last_twofa_at && now() - ord.last_twofa_at < 60_000) {
          const wait = Math.ceil((60_000 - (now() - ord.last_twofa_at)) / 1000);
          throw err.rate(`Новый код можно запросить через ${wait} с`, wait);
        }
        ord.twofa_count += 1;
        ord.last_twofa_at = now();
        const t = now();
        const req: TwoFaRec = { id: newId("tf"), order_id: ord.id, status: "waiting", created_at: iso(t), expires_at: iso(t + 5 * MIN) };
        world.twofa.set(req.id, req);
        // «Продавец» отвечает через ~4 секунды случайным кодом.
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
        if (ord.status !== "delivered") throw err.conflict("Сначала откройте данные Apple ID и установите приложение");
        ord.status = "completed";
        audit("order.confirm", `order:${ord.id}`);
        return orderView(ord);
      }),
    dispute: (id, reason, o) =>
      mutate(o, "orders.dispute", () => {
        const ord = myOrder(id);
        const text = reason.trim();
        if (text.length < 10 || text.length > 500) throw err.validation("Опишите проблему: от 10 до 500 символов");
        if (ord.status !== "paid" && ord.status !== "delivered") throw err.conflict("Спор можно открыть только по оплаченному заказу");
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
        if (name.length < 2 || name.length > 40) throw err.validation("Название витрины: от 2 до 40 символов");
        if (body.about.trim().length < 10 || body.about.length > 500) throw err.validation("Расскажите о себе: от 10 до 500 символов");
        if (body.contact.trim().length < 3 || body.contact.length > 64) throw err.validation("Укажите контакт для связи");
        if (s.status === "approved") throw err.conflict("Вы уже продавец");
        if (s.status === "pending") throw err.conflict("Заявка уже на проверке");
        if (s.status === "suspended") throw err.conflict("Аккаунт продавца приостановлен");
        s.display_name = name;
        s.about = body.about.trim();
        s.contact = body.contact.trim();
        s.status = "pending";
        s.submitted_at = iso(now());
        s.note = undefined;
        audit("seller.apply", `seller:${s.id}`);
        return { status: s.status, display_name: s.display_name, about: s.about, contact: s.contact, submitted_at: s.submitted_at };
      }),
    dashboard: (o) =>
      read(o, () => {
        requireSeller();
        return sellerDashboardData();
      }),
    offers: (o) =>
      read(o, () => {
        requireSeller();
        return {
          items: [...world.offers.values()]
            .filter((x) => x.seller_id === DEMO_SELLER)
            .sort((a, b) => b.created_at.localeCompare(a.created_at))
            .map(sellerOfferView),
        };
      }),
    createOffer: (body, o) =>
      mutate(o, "seller.offers.create", () => {
        requireSeller();
        if (!world.apps.get(body.app_id) || world.apps.get(body.app_id)!.hidden) throw err.validation("Выберите приложение из каталога");
        if (!Number.isInteger(body.price_stars) || body.price_stars < 1 || body.price_stars > 100_000) throw err.validation("Цена: от 1 до 100 000 Stars");
        if (!STOREFRONT_RE.test(body.storefront)) throw err.validation("Витрина — две латинские буквы (RU, US…)");
        if (!EMAIL_RE.test(body.apple_id)) throw err.validation("Apple ID — это e-mail");
        if (body.apple_password.length < 8 || body.apple_password.length > 128) throw err.validation("Пароль Apple ID: от 8 символов");
        if (!Number.isInteger(body.slots) || body.slots < 1 || body.slots > 1000) throw err.validation("Количество установок: от 1 до 1000");
        if ([...world.offers.values()].some((x) => x.seller_id === DEMO_SELLER && x.app_id === body.app_id)) throw err.conflict("У вас уже есть предложение для этого приложения");
        const rec: OfferRec = {
          id: newId("of"),
          app_id: body.app_id,
          seller_id: DEMO_SELLER,
          price_stars: body.price_stars,
          storefront: body.storefront,
          apple_id: body.apple_id,
          apple_password: body.apple_password,
          slots: body.slots,
          sold: 0,
          active: true,
          created_at: iso(now()),
        };
        world.offers.set(rec.id, rec);
        audit("offer.create", `offer:${rec.id}`);
        return sellerOfferView(rec);
      }),
    updateOffer: (id, patch, o) =>
      mutate(o, "seller.offers.update", () => {
        requireSeller();
        const rec = world.offers.get(id);
        if (!rec || rec.seller_id !== DEMO_SELLER) throw err.notFound("Предложение не найдено");
        if (patch.price_stars !== undefined) {
          if (!Number.isInteger(patch.price_stars) || patch.price_stars < 1 || patch.price_stars > 100_000) throw err.validation("Цена: от 1 до 100 000 Stars");
          rec.price_stars = patch.price_stars;
        }
        if (patch.slots !== undefined) {
          if (!Number.isInteger(patch.slots) || patch.slots < rec.sold || patch.slots > 1000) throw err.validation(`Установок не меньше уже проданных (${rec.sold})`);
          rec.slots = patch.slots;
        }
        if (patch.active !== undefined) rec.active = patch.active;
        if (patch.apple_id !== undefined) {
          if (!EMAIL_RE.test(patch.apple_id)) throw err.validation("Apple ID — это e-mail");
          rec.apple_id = patch.apple_id;
        }
        if (patch.apple_password !== undefined) {
          if (patch.apple_password.length < 8) throw err.validation("Пароль Apple ID: от 8 символов");
          rec.apple_password = patch.apple_password;
        }
        audit("offer.update", `offer:${rec.id}`, Object.keys(patch).filter((k) => k !== "apple_password").join(", ") || "пароль");
        return sellerOfferView(rec);
      }),
    deleteOffer: (id, o) =>
      mutate(o, "seller.offers.delete", () => {
        requireSeller();
        const rec = world.offers.get(id);
        if (!rec || rec.seller_id !== DEMO_SELLER) throw err.notFound("Предложение не найдено");
        const open = [...world.orders.values()].some((x) => x.offer_id === id && ["pending_payment", "paid", "delivered", "disputed"].includes(x.status));
        if (open) throw err.conflict("По предложению есть незавершённые заказы — выключите его вместо удаления");
        world.offers.delete(id);
        audit("offer.delete", `offer:${id}`);
        return { ok: true as const };
      }),
    orders: (o) =>
      read(o, () => {
        requireSeller();
        return {
          items: [...world.orders.values()]
            .filter((x) => x.seller_id === DEMO_SELLER && x.status !== "pending_payment")
            .sort((a, b) => b.created_at.localeCompare(a.created_at))
            .map(sellerOrderView),
        };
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
        if (!/^\d{6}$/.test(code)) throw err.validation("Код — ровно 6 цифр");
        if (r.status !== "waiting") throw err.conflict(r.status === "expired" ? "Запрос истёк" : "На запрос уже ответили");
        const t = now();
        r.status = "answered";
        r.code = code;
        r.answered_at = iso(t);
        r.expires_at = iso(t + 5 * MIN);
        audit("twofa.answer", `order:${r.order_id}`);
        return twoFaView(r, true);
      }),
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
          }).reduce((s, x) => s + x.price_stars, 0));
        }
        return {
          users: world.users.size,
          sellers: [...world.sellers.values()].filter((s) => s.status === "approved").length,
          sellers_pending: [...world.sellers.values()].filter((s) => s.status === "pending").length,
          orders_total: orders.length,
          orders_today: orders.filter((x) => new Date(x.created_at).getTime() >= startToday.getTime()).length,
          disputes_open: orders.filter((x) => x.status === "disputed").length,
          revenue_stars: paid.reduce((s, x) => s + x.price_stars, 0),
          revenue_7d,
        };
      }),
    sellers: (status, o) =>
      read(o, () => {
        requireAdmin();
        return {
          items: [...world.sellers.values()]
            .filter((s) => s.status !== "none" && (!status || s.status === status))
            .sort((a, b) => b.submitted_at.localeCompare(a.submitted_at))
            .map(adminSellerView),
        };
      }),
    sellerAction: (id, action, note, o) =>
      mutate(o, "admin.seller", () => {
        requireAdmin();
        const s = world.sellers.get(id);
        if (!s || s.status === "none") throw err.notFound("Продавец не найден");
        const allowed: Record<typeof action, SellerStatus[]> = {
          approve: ["pending", "rejected"],
          reject: ["pending"],
          suspend: ["approved"],
          restore: ["suspended"],
        };
        if (!allowed[action].includes(s.status)) throw err.conflict("Действие недоступно в текущем статусе");
        s.status = action === "approve" || action === "restore" ? "approved" : action === "reject" ? "rejected" : "suspended";
        if (action === "approve") s.joined_at = iso(now());
        s.note = note?.trim() || undefined;
        audit(`seller.${action}`, `seller:${s.id}`, s.note);
        return adminSellerView(s);
      }),
    apps: (o) =>
      read(o, () => {
        requireAdmin();
        return { items: [...world.apps.values()].map((a) => catalogApp(a, true)).sort((a, b) => a.title.localeCompare(b.title, "ru")) };
      }),
    createApp: (body, o) =>
      mutate(o, "admin.apps.create", () => {
        requireAdmin();
        if (body.title.trim().length < 1 || body.title.length > 60) throw err.validation("Название: до 60 символов");
        if (!/^[A-Za-z0-9.-]{3,155}$/.test(body.bundle_id)) throw err.validation("Bundle ID в формате com.company.app");
        if (!/^\d{5,12}$/.test(body.app_store_id)) throw err.validation("App Store ID — только цифры");
        if (!/^#[0-9A-Fa-f]{6}$/.test(body.color)) throw err.validation("Цвет — #RRGGBB");
        if ([...world.apps.values()].some((a) => a.bundle_id === body.bundle_id)) throw err.conflict("Приложение с таким Bundle ID уже есть");
        const id = body.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || newId("app");
        const rec: AppRec = { id: world.apps.has(id) ? newId(id) : id, ...body, description: "", min_ios: "15.0", hidden: false };
        world.apps.set(rec.id, rec);
        audit("app.create", `app:${rec.id}`);
        return catalogApp(rec, true);
      }),
    updateApp: (id, patch, o) =>
      mutate(o, "admin.apps.update", () => {
        requireAdmin();
        const rec = world.apps.get(id);
        if (!rec) throw err.notFound("Приложение не найдено");
        if (patch.color !== undefined && !/^#[0-9A-Fa-f]{6}$/.test(patch.color)) throw err.validation("Цвет — #RRGGBB");
        Object.assign(rec, patch);
        audit(patch.hidden === true ? "app.hide" : patch.hidden === false ? "app.show" : "app.update", `app:${rec.id}`);
        return catalogApp(rec, true);
      }),
    orders: (status, o) =>
      read(o, () => {
        requireAdmin();
        return {
          items: [...world.orders.values()]
            .filter((x) => !status || x.status === status)
            .sort((a, b) => b.created_at.localeCompare(a.created_at))
            .map(adminOrderView),
        };
      }),
    refund: (id, note, o) =>
      mutate(o, "admin.refund", () => {
        requireAdmin();
        const ord = world.orders.get(id);
        if (!ord) throw err.notFound("Заказ не найден");
        if (!["paid", "delivered", "disputed", "completed"].includes(ord.status)) throw err.conflict("Возврат невозможен в текущем статусе");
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
        if (ord.status !== "disputed") throw err.conflict("Заказ не в споре");
        if (note.trim().length < 3) throw err.validation("Укажите решение");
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
        if (id === ME_ID) throw err.conflict("Нельзя заблокировать себя");
        u.banned = action === "ban";
        audit(`user.${action}`, `user:${id}`, note?.trim() || undefined);
        return adminUserView(u);
      }),
    audit: (limit = 100, o) =>
      read(o, () => {
        requireAdmin();
        return { items: world.audit.slice(0, Math.max(1, Math.min(500, limit))) };
      }),
  },
};
