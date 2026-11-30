// Мелкие помощники экранов покупателя.

import { useEffect, useRef, useState } from "react";
import type { OrderStatus } from "../../api/types";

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
