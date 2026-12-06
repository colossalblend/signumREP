// Мелкие помощники экранов покупателя.

import { useEffect, useRef, useState } from "react";
import type { CatalogApp, CatalogResponse, OrderStatus } from "../../api/types";

// ───── Кэш каталога на время жизни вкладки ─────
// Возврат «Назад» из приложения в Маркет раньше заново монтировал каталог со скелетоном:
// мигание, сдвиг раскладки и полный рендер списка прямо во время анимации перехода.
// Последние ответы держим в памяти — экран рисуется сразу, свежие данные догружаются тихо.

const CATALOG_CACHE_LIMIT = 8;
const catalogCache = new Map<string, CatalogResponse>();

export function getCachedCatalog(key: string): CatalogResponse | undefined {
  return catalogCache.get(key);
}

export function setCachedCatalog(key: string, value: CatalogResponse): void {
  catalogCache.delete(key);
  catalogCache.set(key, value);
  if (catalogCache.size > CATALOG_CACHE_LIMIT) catalogCache.delete(catalogCache.keys().next().value!);
  for (const app of value.items) appPreview.set(app.id, app);
}

// Карточка из каталога — чтобы экран приложения сразу показал иконку, название и
// разработчика (и иконке было куда «прилететь»), пока грузятся предложения.
const appPreview = new Map<string, CatalogApp>();

export function getAppPreview(id: string): CatalogApp | undefined {
  return appPreview.get(id);
}

/** Сравнение версий iOS: -1 / 0 / 1. */
export function cmpVersion(a: string, b: string): number {
  const pa = a.split(".").map((x) => Number(x) || 0);
  const pb = b.split(".").map((x) => Number(x) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

export const iosTooOld = (ios: string | undefined | null, min: string | undefined | null) => !!ios && !!min && cmpVersion(ios, min) < 0;

/** Заказ ещё «в работе» — раздел «Активные». */
export const ACTIVE_STATUSES: OrderStatus[] = ["pending_payment", "paid", "delivered", "disputed"];
export const isActiveStatus = (s: OrderStatus) => ACTIVE_STATUSES.includes(s);

/** Значение с задержкой (поиск). */
export function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Высота элемента (для плавной смены высоты содержимого шита). */
export function useMeasuredHeight<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [height, setHeight] = useState<number | "auto">("auto");
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setHeight(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, height] as const;
}

/**
 * Вызывает onStale, если приложение пробыло в фоне дольше `ms`.
 * Нужен, чтобы стирать показанные данные для входа из памяти.
 */
export function useHiddenTooLong(ms: number, onStale: () => void) {
  const cb = useRef(onStale);
  cb.current = onStale;
  useEffect(() => {
    let hiddenAt: number | null = null;
    const onVis = () => {
      if (document.visibilityState === "hidden") hiddenAt = Date.now();
      else if (hiddenAt !== null) {
        if (Date.now() - hiddenAt > ms) cb.current();
        hiddenAt = null;
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [ms]);
}

/** Короткая подпись iPhone: «iPhone 15 Pro · iOS 18.1». */
export const deviceLabel = (d: { model: string; ios: string }) => `${d.model} · iOS ${d.ios}`;

/**
 * Версия iOS из User-Agent покупателя («CPU iPhone OS 18_5 like Mac OS X» → "18.5"),
 * или null, если открыто не с iPhone/не из WebKit (десктоп, Android, Telegram Desktop и т.п.).
 *
 * ВАЖНО — модель устройства здесь НЕ определяется: Apple намеренно не публикует модель
 * (iPhone 15 / 16 Pro / …) через User-Agent ни в одном браузере на iOS, только платформу
 * и версию системы. Так что это даёт только предзаполнение версии iOS — модель всё ещё
 * выбирает сам покупатель.
 */
export function iosVersionFromUserAgent(ua: string): string | null {
  const m = /CPU (?:iPhone )?OS (\d+)_(\d+)(?:_(\d+))?/.exec(ua);
  if (!m) return null;
  const major = Number(m[1]);
  const minor = Number(m[2]);
  return Number.isFinite(major) && Number.isFinite(minor) ? `${major}.${minor}` : null;
}

/**
 * Ближайшая версия из справочника (ios_versions, от новой к старой), не новее обнаруженной.
 * UA может дать патч-версию, которой нет в списке (список хранит укрупнённые релизы) —
 * берём самую свежую из известных, которая покупателю точно подходит, а не придумываем
 * несуществующую более новую.
 */
export function closestKnownIosVersion(detected: string, known: string[]): string | null {
  let best: string | null = null;
  for (const v of known) {
    if (cmpVersion(v, detected) <= 0 && (best === null || cmpVersion(v, best) > 0)) best = v;
  }
  return best;
}
