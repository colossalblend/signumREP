// HTTP-клиент Signum Market API (/api/v1). Типы ответов — из ./types (источник истины).
// Каждый запрос несёт `Authorization: tma <initData>`; изменяющие — `X-Idempotency-Key`.

import { getInitData } from "../lib/telegram";
import type {
  AdminOrder,
  AdminSeller,
  AdminStats,
  AdminUser,
  AppDetail,
  AuditEntry,
  CatalogApp,
  CatalogResponse,
  Category,
  CreateOrderResponse,
  Credentials,
  ListResponse,
  Me,
  Order,
  OrderStatus,
  SellerApplication,
  SellerDashboard,
  SellerOffer,
  SellerOrder,
  SellerStatus,
  TwoFaRequest,
} from "./types";

// ───────────────────────── Ошибки ─────────────────────────

export class ApiError extends Error {
  /** HTTP-статус; 0 — сеть недоступна или таймаут. */
  readonly status: number;
  /** Машинный код из контракта: bad_request, unauthorized, forbidden, banned, not_found,
   *  conflict, validation, rate_limited, internal; клиентские: network, timeout, aborted. */
  readonly code: string;
  /** Секунды из заголовка Retry-After (для 429). */
  readonly retryAfter: number | null;

  constructor(status: number, code: string, message: string, retryAfter: number | null = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

export function isApiError(e: unknown): e is ApiError {
  return e instanceof ApiError;
}

const STATUS_CODES: Record<number, [string, string]> = {
  400: ["bad_request", "Некорректный запрос"],
  401: ["unauthorized", "Сессия Telegram устарела. Откройте приложение заново."],
  403: ["forbidden", "Недостаточно прав"],
  404: ["not_found", "Не найдено"],
  409: ["conflict", "Действие сейчас недоступно"],
  422: ["validation", "Проверьте введённые данные"],
  429: ["rate_limited", "Слишком часто. Попробуйте чуть позже."],
  500: ["internal", "Ошибка сервера. Попробуйте ещё раз."],
};

/** Человеческий текст ошибки для тостов. */
export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error && e.message) return e.message;
  return "Что-то пошло не так";
}

// ───────────────────────── Опции и интерфейс ─────────────────────────

export interface ReadOptions {
  signal?: AbortSignal;
}

export interface MutateOptions {
  signal?: AbortSignal;
  /** Передайте свой ключ, чтобы повтор запроса (ретрай) был идемпотентным. Иначе — новый uuid. */
  idempotencyKey?: string;
}

export interface CatalogQuery {
  query?: string;
  category?: Category | "all";
  sort?: "popular" | "price_asc" | "price_desc" | "rating";
}

export interface SellerApplyBody {
  display_name: string;
  about: string;
  contact: string;
}

export interface CreateOfferBody {
  app_id: string;
  price_stars: number;
  storefront: string;
  apple_id: string;
  apple_password: string;
  slots: number;
}

export type UpdateOfferBody = Partial<{
  price_stars: number;
  slots: number;
  active: boolean;
  apple_id: string;
  apple_password: string;
}>;

export interface CreateAppBody {
  title: string;
  bundle_id: string;
  app_store_id: string;
  developer: string;
  category: Category;
  color: string;
  icon_url?: string;
}

export type UpdateAppBody = Partial<CreateAppBody & { hidden: boolean }>;

export type SellerAction = "approve" | "reject" | "suspend" | "restore";
export type UserAction = "ban" | "unban";

/** Полный интерфейс API — его реализуют и HTTP-клиент, и мок (./mock.ts). */
export interface Api {
  /** GET /me */
  me(o?: ReadOptions): Promise<Me>;
  catalog: {
    /** GET /catalog */
    list(q?: CatalogQuery, o?: ReadOptions): Promise<CatalogResponse>;
    /** GET /apps/{app_id} */
    app(appId: string, o?: ReadOptions): Promise<AppDetail>;
  };
  orders: {
    /** POST /orders → заказ + invoice_link для openInvoice() */
    create(offerId: string, o?: MutateOptions): Promise<CreateOrderResponse>;
    /** GET /orders */
    list(o?: ReadOptions): Promise<ListResponse<Order>>;
    /** GET /orders/{id} */
    get(orderId: string, o?: ReadOptions): Promise<Order>;
    /** POST /orders/{id}/reveal — данные Apple ID (только paid/delivered, до access_until) */
    reveal(orderId: string, o?: MutateOptions): Promise<Credentials>;
    /** POST /orders/{id}/2fa — запросить код у продавца (раз в 60 с, ≤ 5 на заказ) */
    requestTwoFa(orderId: string, o?: MutateOptions): Promise<TwoFaRequest>;
    /** GET /orders/{id}/2fa — последний запрос (код виден 5 минут) или null */
    getTwoFa(orderId: string, o?: ReadOptions): Promise<TwoFaRequest | null>;
    /** POST /orders/{id}/confirm → completed */
    confirm(orderId: string, o?: MutateOptions): Promise<Order>;
    /** POST /orders/{id}/dispute — reason 10–500 символов → disputed */
    dispute(orderId: string, reason: string, o?: MutateOptions): Promise<Order>;
  };
  seller: {
    /** POST /seller/apply */
    apply(body: SellerApplyBody, o?: MutateOptions): Promise<SellerApplication>;
    /** GET /seller/dashboard */
    dashboard(o?: ReadOptions): Promise<SellerDashboard>;
    /** GET /seller/offers */
    offers(o?: ReadOptions): Promise<ListResponse<SellerOffer>>;
    /** POST /seller/offers */
    createOffer(body: CreateOfferBody, o?: MutateOptions): Promise<SellerOffer>;
    /** PATCH /seller/offers/{id} */
    updateOffer(offerId: string, patch: UpdateOfferBody, o?: MutateOptions): Promise<SellerOffer>;
    /** DELETE /seller/offers/{id} */
    deleteOffer(offerId: string, o?: MutateOptions): Promise<{ ok: true }>;
    /** GET /seller/orders */
    orders(o?: ReadOptions): Promise<ListResponse<SellerOrder>>;
    /** GET /seller/2fa — ожидающие запросы кодов */
    twoFa(o?: ReadOptions): Promise<ListResponse<TwoFaRequest>>;
    /** POST /seller/2fa/{request_id} — code: ровно 6 цифр */
    answerTwoFa(requestId: string, code: string, o?: MutateOptions): Promise<TwoFaRequest>;
  };
  admin: {
    /** GET /admin/stats */
    stats(o?: ReadOptions): Promise<AdminStats>;
    /** GET /admin/sellers?status= */
    sellers(status?: Exclude<SellerStatus, "none">, o?: ReadOptions): Promise<ListResponse<AdminSeller>>;
    /** POST /admin/sellers/{id}/{approve|reject|suspend|restore} */
    sellerAction(sellerId: string, action: SellerAction, note?: string, o?: MutateOptions): Promise<AdminSeller>;
    /** GET /admin/apps */
    apps(o?: ReadOptions): Promise<ListResponse<CatalogApp>>;
    /** POST /admin/apps */
    createApp(body: CreateAppBody, o?: MutateOptions): Promise<CatalogApp>;
    /** PATCH /admin/apps/{id} */
    updateApp(appId: string, patch: UpdateAppBody, o?: MutateOptions): Promise<CatalogApp>;
    /** GET /admin/orders?status= */
    orders(status?: OrderStatus, o?: ReadOptions): Promise<ListResponse<AdminOrder>>;
    /** POST /admin/orders/{id}/refund */
    refund(orderId: string, note: string, o?: MutateOptions): Promise<AdminOrder>;
    /** POST /admin/orders/{id}/resolve — спор закрыт в пользу продавца */
    resolve(orderId: string, note: string, o?: MutateOptions): Promise<AdminOrder>;
    /** GET /admin/users?query= */
    users(query?: string, o?: ReadOptions): Promise<ListResponse<AdminUser>>;
    /** POST /admin/users/{id}/{ban|unban} */
    userAction(userId: number, action: UserAction, note?: string, o?: MutateOptions): Promise<AdminUser>;
    /** GET /admin/audit?limit= */
    audit(limit?: number, o?: ReadOptions): Promise<ListResponse<AuditEntry>>;
  };
}

// ───────────────────────── fetch-обёртка ─────────────────────────

const BASE = "/api/v1";
const TIMEOUT_MS = 15_000;

type Method = "GET" | "POST" | "PATCH" | "DELETE";

function uuid(): string {
  const c: Crypto = globalThis.crypto;
  if (typeof c.randomUUID === "function") return c.randomUUID();
  // Запасной вариант для старых WebView (randomUUID есть только с iOS 15.4): uuid v4 из getRandomValues.
  const b = c.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export const newIdempotencyKey = uuid;

function qs(params: Record<string, string | number | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

const seg = (s: string | number) => encodeURIComponent(String(s));

async function request<T>(
  method: Method,
  path: string,
  body?: unknown,
  opts: MutateOptions = {},
): Promise<T> {
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = window.setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, TIMEOUT_MS);
  const onOuterAbort = () => ctrl.abort();
  opts.signal?.addEventListener("abort", onOuterAbort, { once: true });

  const headers: Record<string, string> = {
    Accept: "application/json",
    Authorization: `tma ${getInitData()}`,
  };
  if (method !== "GET") headers["X-Idempotency-Key"] = opts.idempotencyKey ?? uuid();
  if (body !== undefined) headers["Content-Type"] = "application/json";

  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
    });
  } catch (e) {
    if (timedOut) throw new ApiError(0, "timeout", "Сервер не ответил за 15 секунд. Проверьте связь.");
    if (opts.signal?.aborted) throw new ApiError(0, "aborted", "Запрос отменён");
    throw new ApiError(0, "network", "Нет связи с сервером");
  } finally {
    window.clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onOuterAbort);
  }

  const text = await res.text().catch(() => "");
  let json: unknown = undefined;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
  }

  if (!res.ok) {
    const fallback = STATUS_CODES[res.status] ?? ["http_" + res.status, "Ошибка " + res.status];
    const err = (json as { error?: { code?: unknown; message?: unknown } } | undefined)?.error;
    const code = typeof err?.code === "string" ? err.code : fallback[0];
    const message = typeof err?.message === "string" && err.message ? err.message : fallback[1];
    const ra = res.headers.get("Retry-After");
    const retryAfter = ra && /^\d+$/.test(ra) ? Number(ra) : null;
    throw new ApiError(res.status, code, message, retryAfter);
  }
  return json as T;
}

// ───────────────────────── Реальный API ─────────────────────────

export const httpApi: Api = {
  me: (o) => request("GET", "/me", undefined, o),
  catalog: {
    list: (q = {}, o) =>
      request("GET", "/catalog" + qs({ query: q.query, category: q.category === "all" ? undefined : q.category, sort: q.sort }), undefined, o),
    app: (appId, o) => request("GET", `/apps/${seg(appId)}`, undefined, o),
  },
  orders: {
    create: (offerId, o) => request("POST", "/orders", { offer_id: offerId }, o),
    list: (o) => request("GET", "/orders", undefined, o),
    get: (id, o) => request("GET", `/orders/${seg(id)}`, undefined, o),
    reveal: (id, o) => request("POST", `/orders/${seg(id)}/reveal`, undefined, o),
    requestTwoFa: (id, o) => request("POST", `/orders/${seg(id)}/2fa`, undefined, o),
    getTwoFa: (id, o) => request("GET", `/orders/${seg(id)}/2fa`, undefined, o),
    confirm: (id, o) => request("POST", `/orders/${seg(id)}/confirm`, undefined, o),
    dispute: (id, reason, o) => request("POST", `/orders/${seg(id)}/dispute`, { reason }, o),
  },
  seller: {
    apply: (body, o) => request("POST", "/seller/apply", body, o),
    dashboard: (o) => request("GET", "/seller/dashboard", undefined, o),
    offers: (o) => request("GET", "/seller/offers", undefined, o),
    createOffer: (body, o) => request("POST", "/seller/offers", body, o),
    updateOffer: (id, patch, o) => request("PATCH", `/seller/offers/${seg(id)}`, patch, o),
    deleteOffer: (id, o) => request("DELETE", `/seller/offers/${seg(id)}`, undefined, o),
    orders: (o) => request("GET", "/seller/orders", undefined, o),
    twoFa: (o) => request("GET", "/seller/2fa", undefined, o),
    answerTwoFa: (id, code, o) => request("POST", `/seller/2fa/${seg(id)}`, { code }, o),
  },
  admin: {
    stats: (o) => request("GET", "/admin/stats", undefined, o),
    sellers: (status, o) => request("GET", "/admin/sellers" + qs({ status }), undefined, o),
    sellerAction: (id, action, note, o) =>
      request("POST", `/admin/sellers/${seg(id)}/${action}`, note ? { note } : {}, o),
    apps: (o) => request("GET", "/admin/apps", undefined, o),
    createApp: (body, o) => request("POST", "/admin/apps", body, o),
    updateApp: (id, patch, o) => request("PATCH", `/admin/apps/${seg(id)}`, patch, o),
    orders: (status, o) => request("GET", "/admin/orders" + qs({ status }), undefined, o),
    refund: (id, note, o) => request("POST", `/admin/orders/${seg(id)}/refund`, { note }, o),
    resolve: (id, note, o) => request("POST", `/admin/orders/${seg(id)}/resolve`, { note }, o),
    users: (query, o) => request("GET", "/admin/users" + qs({ query }), undefined, o),
    userAction: (id, action, note, o) =>
      request("POST", `/admin/users/${seg(id)}/${action}`, note ? { note } : {}, o),
    audit: (limit = 100, o) => request("GET", "/admin/audit" + qs({ limit }), undefined, o),
  },
};
