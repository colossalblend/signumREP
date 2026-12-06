// Мини-хук загрузки данных: {data, error, loading, reload, setData}.
// Пример: const { data, loading, error, reload } = useAsync(() => api.orders.list(), []);

import { useCallback, useEffect, useRef, useState, type DependencyList } from "react";
import type { ApiError } from "../api/client";

export interface AsyncState<T> {
  data: T | undefined;
  error: ApiError | Error | undefined;
  loading: boolean;
  /** Повторить запрос. silent=true — без сброса data и без loading (фоновое обновление). */
  reload: (silent?: boolean) => Promise<void>;
  setData: (next: T | ((prev: T | undefined) => T)) => void;
}

/**
 * initialData — уже известные данные (кэш прошлого визита): экран рисуется сразу, без
 * скелетона и без сдвига раскладки, а запрос идёт в фоне и тихо обновляет их.
 * Читается только при монтировании.
 */
export function useAsync<T>(fn: (signal: AbortSignal) => Promise<T>, deps: DependencyList, initialData?: T): AsyncState<T> {
  const [data, setDataState] = useState<T | undefined>(initialData);
  const [error, setError] = useState<ApiError | Error>();
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const ctrlRef = useRef<AbortController | null>(null);

  const run = useCallback(async (silent = false) => {
    ctrlRef.current?.abort();
    const ctrl = new AbortController();
    ctrlRef.current = ctrl;
    if (!silent) setLoading(true);
    try {
      const result = await fnRef.current(ctrl.signal);
      if (ctrl.signal.aborted) return;
      setDataState(result);
      setError(undefined);
    } catch (e) {
      if (ctrl.signal.aborted) return;
      setError(e as Error);
    } finally {
      if (!ctrl.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void run();
    return () => ctrlRef.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  const setData = useCallback((next: T | ((prev: T | undefined) => T)) => {
    setDataState((prev) => (typeof next === "function" ? (next as (p: T | undefined) => T)(prev) : next));
  }, []);

  return { data, error, loading, reload: run, setData };
}

/** setInterval, который не дёргается при каждом рендере. delay=null — пауза. */
export function useInterval(cb: () => void, delay: number | null) {
  const ref = useRef(cb);
  ref.current = cb;
  useEffect(() => {
    if (delay === null) return;
    const id = window.setInterval(() => ref.current(), delay);
    return () => window.clearInterval(id);
  }, [delay]);
}

/** Текущее время, обновляемое каждые `every` мс (для таймеров «осталось 4:59»). */
export function useNow(every = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useInterval(() => setNow(Date.now()), every);
  return now;
}
