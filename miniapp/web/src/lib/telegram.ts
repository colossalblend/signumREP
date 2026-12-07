// Типизированная обёртка над window.Telegram.WebApp.
// Вне Telegram (обычный браузер) всё работает как безопасные no-op с разумными
// запасными вариантами, чтобы приложение можно было смотреть в демо-режиме.

import { useEffect, useRef } from "react";

// ───────────────────────── Типы SDK (только то, что используем) ─────────────────────────

type Inset = { top: number; bottom: number; left: number; right: number };
type HapticImpact = "light" | "medium" | "heavy" | "rigid" | "soft";
type HapticNotification = "error" | "success" | "warning";
export type InvoiceStatus = "paid" | "cancelled" | "failed" | "pending";
export type ColorScheme = "light" | "dark";

interface TgBackButton {
  isVisible: boolean;
  show(): void;
  hide(): void;
  onClick(cb: () => void): void;
  offClick(cb: () => void): void;
}

interface TgHaptic {
  impactOccurred(style: HapticImpact): void;
  notificationOccurred(type: HapticNotification): void;
  selectionChanged(): void;
}

export interface TgThemeParams {
  bg_color?: string;
  text_color?: string;
  hint_color?: string;
  link_color?: string;
  button_color?: string;
  button_text_color?: string;
  secondary_bg_color?: string;
  header_bg_color?: string;
  bottom_bar_bg_color?: string;
  accent_text_color?: string;
  section_bg_color?: string;
  destructive_text_color?: string;
}

interface TgWebAppUser {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  language_code?: string;
  photo_url?: string;
}

type TgEvent =
  | "themeChanged"
  | "viewportChanged"
  | "safeAreaChanged"
  | "contentSafeAreaChanged"
  | "fullscreenChanged"
  | "activated"
  | "deactivated";

interface TgWebApp {
  initData: string;
  initDataUnsafe: { user?: TgWebAppUser; start_param?: string; auth_date?: number };
  version: string;
  platform: string;
  colorScheme: ColorScheme;
  themeParams: TgThemeParams;
  isExpanded: boolean;
  isFullscreen?: boolean;
  viewportHeight: number;
  viewportStableHeight: number;
  safeAreaInset?: Inset;
  contentSafeAreaInset?: Inset;
  isVerticalSwipesEnabled?: boolean;
  BackButton: TgBackButton;
  HapticFeedback: TgHaptic;
  ready(): void;
  expand(): void;
  close(): void;
  isVersionAtLeast(version: string): boolean;
  setHeaderColor(color: string): void;
  setBackgroundColor(color: string): void;
  setBottomBarColor?(color: string): void;
  disableVerticalSwipes?(): void;
  enableVerticalSwipes?(): void;
  enableClosingConfirmation(): void;
  disableClosingConfirmation(): void;
  openLink(url: string, options?: { try_instant_view?: boolean }): void;
  openTelegramLink(url: string): void;
  openInvoice(url: string, callback?: (status: InvoiceStatus) => void): void;
  showConfirm(message: string, callback?: (ok: boolean) => void): void;
  onEvent(event: TgEvent, cb: () => void): void;
  offEvent(event: TgEvent, cb: () => void): void;
}

declare global {
  interface Window {
    Telegram?: { WebApp?: TgWebApp };
  }
}

// ───────────────────────── Доступ ─────────────────────────

function webApp(): TgWebApp | null {
  return typeof window !== "undefined" ? window.Telegram?.WebApp ?? null : null;
}

/** true — открыто внутри Telegram и есть подписанные initData. */
export function isInTelegram(): boolean {
  const wa = webApp();
  return !!wa && typeof wa.initData === "string" && wa.initData.length > 0;
}

/** Подписанная строка initData для заголовка `Authorization: tma …` ("" вне Telegram). */
export function getInitData(): string {
  return isInTelegram() ? webApp()!.initData : "";
}

/** Пользователь из initDataUnsafe — ТОЛЬКО для отображения, не для решений. */
export function getUnsafeUser(): TgWebAppUser | null {
  return webApp()?.initDataUnsafe?.user ?? null;
}

export function getStartParam(): string | null {
  return webApp()?.initDataUnsafe?.start_param ?? null;
}

export function platform(): string {
  return webApp()?.platform ?? "web";
}

/**
 * Ждёт появления window.Telegram.WebApp — SDK теперь грузится с defer (index.html), а не
 * блокирующим синхронным тегом. Порядок выполнения скриптов по спецификации уже гарантирует,
 * что SDK отработает раньше main.tsx, но это подстраховка на случай нестандартного поведения
 * конкретного WebView (сторонние Android-клиенты, старые iOS) — короткий таймаут вместо
 * зависания. Используется в main.tsx до импорта модулей, которые на старте читают
 * window.Telegram (src/api/index.ts: isInTelegram()/outsideTelegram) — иначе боевая сборка
 * внутри Telegram могла бы один раз ошибочно решить, что она открыта вне Telegram.
 */
export function waitForTelegramSdk(timeoutMs = 2000): Promise<void> {
  if (typeof window === "undefined" || window.Telegram?.WebApp) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearInterval(poll);
      window.clearTimeout(timer);
      resolve();
    };
    const poll = window.setInterval(() => {
      if (window.Telegram?.WebApp) finish();
    }, 20);
    const timer = window.setTimeout(finish, timeoutMs);
  });
}

function atLeast(version: string): boolean {
  const wa = webApp();
  if (!wa || !isInTelegram()) return false;
  try {
    return wa.isVersionAtLeast(version);
  } catch {
    return false;
  }
}

// ───────────────────────── Тема ─────────────────────────

type ThemeOverride = ColorScheme | "auto";
let themeOverride: ThemeOverride = "auto";
const themeListeners = new Set<(scheme: ColorScheme) => void>();

function systemScheme(): ColorScheme {
  if (isInTelegram()) return webApp()!.colorScheme === "light" ? "light" : "dark";
  return window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

export function currentScheme(): ColorScheme {
  return themeOverride === "auto" ? systemScheme() : themeOverride;
}

function applyTheme() {
  const scheme = currentScheme();
  const root = document.documentElement;
  root.dataset.theme = scheme;
  const bg = scheme === "light" ? "#FFF4EA" : "#140E12";
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute("content", bg));
  const wa = webApp();
  if (wa && isInTelegram()) {
    // Шапка и фон Telegram в цвет нашего фона — без «шва» сверху и снизу.
    try {
      if (atLeast("6.1")) {
        wa.setHeaderColor(bg);
        wa.setBackgroundColor(bg);
      }
      if (atLeast("7.10")) wa.setBottomBarColor?.(bg);
    } catch {
      /* старый клиент */
    }
  }
  themeListeners.forEach((cb) => cb(scheme));
}

/** Принудительная тема (демо-переключатель). "auto" — как в Telegram/системе. */
export function setThemeOverride(next: ThemeOverride) {
  themeOverride = next;
  try {
    localStorage.setItem("sm.theme", next);
  } catch {
    /* приватный режим */
  }
  applyTheme();
}

export function getThemeOverride(): ThemeOverride {
  return themeOverride;
}

export function onThemeChange(cb: (scheme: ColorScheme) => void): () => void {
  themeListeners.add(cb);
  return () => themeListeners.delete(cb);
}

// ───────────────────────── Безопасные зоны и высота ─────────────────────────

function applyInsets() {
  const wa = webApp();
  const root = document.documentElement.style;
  if (!wa || !isInTelegram()) {
    root.setProperty("--tg-viewport-stable-height", `${window.innerHeight}px`);
    return;
  }
  const safe = wa.safeAreaInset ?? { top: 0, bottom: 0, left: 0, right: 0 };
  const content = wa.contentSafeAreaInset ?? { top: 0, bottom: 0, left: 0, right: 0 };
  // В полноэкранном режиме сверху и системная зона, и шапка Telegram (кнопки «Закрыть», «…»).
  root.setProperty("--tg-inset-top", `${(safe.top || 0) + (content.top || 0)}px`);
  root.setProperty("--tg-inset-bottom", `${(safe.bottom || 0) + (content.bottom || 0)}px`);
  root.setProperty("--tg-inset-left", `${(safe.left || 0) + (content.left || 0)}px`);
  root.setProperty("--tg-inset-right", `${(safe.right || 0) + (content.right || 0)}px`);
  const stable = wa.viewportStableHeight || window.innerHeight;
  root.setProperty("--tg-viewport-stable-height", `${stable}px`);
}

// ───────────────────────── Инициализация ─────────────────────────

let initialized = false;

/** Вызывается один раз из main.tsx до рендера. */
export function initTelegram() {
  if (initialized) return;
  initialized = true;
  try {
    const saved = localStorage.getItem("sm.theme");
    if (saved === "light" || saved === "dark" || saved === "auto") themeOverride = saved;
  } catch {
    /* нет доступа к storage */
  }

  const wa = webApp();
  if (wa && isInTelegram()) {
    try {
      wa.ready();
      wa.expand();
      // Свайп вниз по контенту не должен сворачивать мини-апп (шиты, списки).
      if (atLeast("7.7")) wa.disableVerticalSwipes?.();
    } catch {
      /* ignore */
    }
    const onTheme = () => applyTheme();
    wa.onEvent("themeChanged", onTheme);
    wa.onEvent("viewportChanged", applyInsets);
    wa.onEvent("safeAreaChanged", applyInsets);
    wa.onEvent("contentSafeAreaChanged", applyInsets);
    wa.onEvent("fullscreenChanged", applyInsets);
    // Мини-апп свёрнут или Telegram ушёл в фон (Bot API 8.0): ставим на паузу все CSS-анимации
    // (спиннеры, пульсации, мерцание скелетонов) — WebView продолжает их считать и тратить батарею.
    wa.onEvent("deactivated", () => {
      document.documentElement.dataset.active = "false";
    });
    wa.onEvent("activated", () => {
      delete document.documentElement.dataset.active;
    });
    document.documentElement.dataset.platform = wa.platform;
  } else {
    window.addEventListener("resize", applyInsets, { passive: true });
    window
      .matchMedia?.("(prefers-color-scheme: light)")
      .addEventListener?.("change", () => themeOverride === "auto" && applyTheme());
    document.documentElement.dataset.platform = "web";
  }

  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  const syncMotion = () => {
    if (reduce?.matches) document.documentElement.dataset.motion = "reduce";
    else delete document.documentElement.dataset.motion;
  };
  syncMotion();
  reduce?.addEventListener?.("change", syncMotion);

  applyTheme();
  applyInsets();
}

// ───────────────────────── Кнопка «Назад» ─────────────────────────
// Стек обработчиков: последний зарегистрированный (например, открытый шит)
// перехватывает нажатие, после его снятия управление возвращается странице.

const backStack: { id: number; handler: () => void }[] = [];
let backSeq = 0;
const backListeners = new Set<(visible: boolean) => void>();

function onNativeBack() {
  const top = backStack[backStack.length - 1];
  top?.handler();
}

function syncBackButton() {
  const visible = backStack.length > 0;
  backListeners.forEach((cb) => cb(visible));
  const wa = webApp();
  if (!wa || !isInTelegram() || !atLeast("6.1")) return;
  if (visible) wa.BackButton.show();
  else wa.BackButton.hide();
}

let nativeBackBound = false;
function bindNativeBack() {
  const wa = webApp();
  if (nativeBackBound || !wa || !isInTelegram() || !atLeast("6.1")) return;
  wa.BackButton.onClick(onNativeBack);
  nativeBackBound = true;
}

/** Есть ли у платформы своя кнопка «Назад» (в браузере рисуем собственную). */
export function hasNativeBackButton(): boolean {
  return isInTelegram() && atLeast("6.1");
}

/** Нажать «Назад» программно (для собственной кнопки в браузере). */
export function triggerBack() {
  onNativeBack();
}

export function onBackVisibilityChange(cb: (visible: boolean) => void): () => void {
  backListeners.add(cb);
  cb(backStack.length > 0);
  return () => backListeners.delete(cb);
}

/**
 * Показывает Telegram BackButton, пока компонент смонтирован и onBack не null.
 * Обработчик всегда свежий (через ref), повторная подписка не нужна.
 */
export function useBackButton(onBack: (() => void) | null) {
  const ref = useRef(onBack);
  ref.current = onBack;
  const enabled = onBack !== null;
  useEffect(() => {
    if (!enabled) return;
    bindNativeBack();
    const id = ++backSeq;
    backStack.push({ id, handler: () => ref.current?.() });
    syncBackButton();
    return () => {
      const idx = backStack.findIndex((e) => e.id === id);
      if (idx >= 0) backStack.splice(idx, 1);
      syncBackButton();
    };
  }, [enabled]);
}

// ───────────────────────── Haptics ─────────────────────────

function hapticCall(fn: (h: TgHaptic) => void) {
  const wa = webApp();
  if (!wa || !isInTelegram() || !atLeast("6.1")) return;
  try {
    fn(wa.HapticFeedback);
  } catch {
    /* ignore */
  }
}

export const haptic = {
  /** Лёгкое касание — обычные кнопки. */
  tap: () => hapticCall((h) => h.impactOccurred("light")),
  /** Плотное нажатие — главные действия. */
  press: () => hapticCall((h) => h.impactOccurred("medium")),
  /** Тяжёлый удар — удаление, необратимые действия. */
  heavy: () => hapticCall((h) => h.impactOccurred("heavy")),
  /** Мягкий — перетаскивание шита, «жидкие» элементы. */
  soft: () => hapticCall((h) => h.impactOccurred("soft")),
  /** Выбор в списке/сегменте/табах. */
  select: () => hapticCall((h) => h.selectionChanged()),
  success: () => hapticCall((h) => h.notificationOccurred("success")),
  warning: () => hapticCall((h) => h.notificationOccurred("warning")),
  error: () => hapticCall((h) => h.notificationOccurred("error")),
};

// ───────────────────────── Оплата Telegram Stars (второй вариант оплаты) ─────────────────────────
// Основной путь оплаты — см. lib/payments.ts → openPayment().

type MockInvoiceHandler = (link: string) => Promise<InvoiceStatus>;
let mockInvoiceHandler: MockInvoiceHandler | null = null;

/** Мок-API регистрирует обработчик ссылок вида `mock://invoice/…`. */
export function registerMockInvoiceHandler(handler: MockInvoiceHandler | null) {
  mockInvoiceHandler = handler;
}

/**
 * Открывает счёт Telegram Stars. Промис резолвится статусом закрытия счёта.
 * Статус «paid» — только сигнал UI: истину о заказе знает сервер (GET /orders/{id}).
 */
export function openInvoice(link: string): Promise<InvoiceStatus> {
  if (link.startsWith("mock://")) {
    return mockInvoiceHandler ? mockInvoiceHandler(link) : Promise.resolve("failed");
  }
  const wa = webApp();
  if (!wa || !isInTelegram() || !atLeast("6.1")) return Promise.resolve("failed");
  return new Promise((resolve) => {
    try {
      wa.openInvoice(link, (status) => resolve(status));
    } catch {
      resolve("failed");
    }
  });
}

// ───────────────────────── Внешние ссылки ─────────────────────────

const EXTERNAL_HOSTS = new Set(["apps.apple.com", "itunes.apple.com", "yoomoney.ru", "yookassa.ru"]);
const EXTERNAL_SUFFIXES = [".yookassa.ru", ".yoomoney.ru"];
const TELEGRAM_HOSTS = new Set(["t.me"]);

/** Разрешён ли адрес для открытия наружу (белый список из CONTRACT.md). */
export function isAllowedExternal(url: string): boolean {
  try {
    // Только абсолютный https без логина/пароля в адресе и без нестандартного порта. Хост сравнивается
    // целиком (Set) или по суффиксу с точкой — «apps.apple.com.evil.com» и «evilyookassa.ru» не пройдут.
    if (typeof url !== "string" || url.length > 2048 || !/^https:\/\//i.test(url)) return false;
    const u = new URL(url);
    if (u.protocol !== "https:" || u.username || u.password || u.port) return false;
    const host = u.hostname.toLowerCase();
    return TELEGRAM_HOSTS.has(host) || EXTERNAL_HOSTS.has(host) || EXTERNAL_SUFFIXES.some((s) => host.endsWith(s));
  } catch {
    return false;
  }
}

/**
 * Открывает внешнюю ссылку ТОЛЬКО из белого списка: App Store, ЮMoney/ЮKassa (оплата), t.me.
 * Возвращает false и ничего не делает для остальных адресов.
 */
export function openExternal(url: string): boolean {
  if (!isAllowedExternal(url)) return false;
  const parsed = new URL(url);
  const wa = webApp();
  if (TELEGRAM_HOSTS.has(parsed.hostname.toLowerCase())) {
    if (wa && isInTelegram()) wa.openTelegramLink(parsed.toString());
    else window.open(parsed.toString(), "_blank", "noopener,noreferrer");
    return true;
  }
  if (wa && isInTelegram()) wa.openLink(parsed.toString());
  else window.open(parsed.toString(), "_blank", "noopener,noreferrer");
  return true;
}

/** Ссылка на приложение в App Store по числовому id. */
export function appStoreUrl(appStoreId: string): string {
  return `https://apps.apple.com/app/id${encodeURIComponent(appStoreId.replace(/\D/g, ""))}`;
}

// ───────────────────────── Диалоги ─────────────────────────

/** Нативное подтверждение Telegram (или window.confirm в браузере). */
export function confirmDialog(message: string): Promise<boolean> {
  const wa = webApp();
  if (wa && isInTelegram() && atLeast("6.2")) {
    return new Promise((resolve) => wa.showConfirm(message, (ok) => resolve(!!ok)));
  }
  return Promise.resolve(window.confirm(message));
}

/** Спрашивать подтверждение при закрытии мини-аппа (несохранённая форма). */
export function setClosingConfirmation(enabled: boolean) {
  const wa = webApp();
  if (!wa || !isInTelegram() || !atLeast("6.2")) return;
  if (enabled) wa.enableClosingConfirmation();
  else wa.disableClosingConfirmation();
}

// ───────────────────────── Запуск: хэш и start_param ─────────────────────────

/**
 * Telegram дописывает параметры запуска в хэш (`#tgWebAppData=…&tgWebAppVersion=…`). SDK уже
 * прочитал их к этому моменту, поэтому вычищаем, оставляя только маршрут HashRouter:
 *   "#/orders/o_1&tgWebAppData=…" → "#/orders/o_1",  "#tgWebAppData=…" → "#/".
 * Вызывается в main.tsx до монтирования роутера.
 */
export function normalizeLaunchHash() {
  const raw = window.location.hash;
  if (!raw.includes("tgWebApp")) return;
  const body = raw.slice(1);
  const idx = body.search(/[?&#]?tgWebApp/);
  let route = idx >= 0 ? body.slice(0, idx) : body;
  if (!route.startsWith("/")) route = "/";
  history.replaceState(history.state, "", `${window.location.pathname}${window.location.search}#${route}`);
}

/** start_param вида `order_<id>` → путь экрана заказа (или null). */
export function startRoute(): string | null {
  const sp = getStartParam();
  if (!sp) return null;
  const m = /^order_([A-Za-z0-9_-]{1,64})$/.exec(sp);
  return m ? `/orders/${m[1]}` : null;
}

/** Отдельный разрешённый адрес только для выдачи установки. */
export function openInstallLink(url: string): boolean {
  const origin = String(import.meta.env.VITE_SIGNUM_INSTALL_ORIGIN || "").replace(/\/+$/, "");
  if (!/^https:\/\/(?:[a-z0-9-]+\.)+[a-z]{2,63}$/i.test(origin)) return false;
  const prefix = origin + "/install#";
  if (!url.startsWith(prefix) || !/^[A-Za-z0-9_-]{43,128}$/.test(url.slice(prefix.length))) return false;
  const wa = webApp();
  if (wa && isInTelegram()) wa.openLink(url);
  else window.open(url, "_blank", "noopener,noreferrer");
  return true;
}
