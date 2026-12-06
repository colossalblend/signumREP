/**
 * Небольшие помощники для плавных длинных списков (идея #14) — без внешних зависимостей.
 *
 * - useStableCallback: функция с постоянной ссылкой, которая всегда вызывает свежую версию
 *   обработчика. Нужна, чтобы строки в React.memo не перерисовывались из-за новых колбэков.
 * - useDebouncedValue: значение, которое обновляется после паузы (для полей поиска,
 *   фильтрующих большие списки). Сброс в пустую строку применяется сразу.
 * - useIncrementalList: прогрессивный рендер — сначала первая порция строк, следующие
 *   дорисовываются, когда сторож (sentinel) у конца списка подходит к области видимости.
 *   Работает внутри любого существующего скролл-контейнера (IntersectionObserver с root=null
 *   учитывает обрезку предками). Вместе с CSS-классами .cv-row/.cv-card (content-visibility)
 *   даёт почти тот же выигрыш, что и виртуализация, но не ломает Tab-навигацию, якоря тура
 *   и поиск по странице для уже показанных строк.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export function useStableCallback<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const ref = useRef(fn);
  useLayoutEffect(() => {
    ref.current = fn;
  });
  return useCallback((...args: A) => ref.current(...args), []);
}

export function useDebouncedValue<T>(value: T, delayMs = 180): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    if (value === "" || value === null || value === undefined) {
      setDebounced(value);
      return;
    }
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

export interface IncrementalList<T> {
  /** Строки, которые нужно отрендерить сейчас. */
  visible: T[];
  /** Сколько ещё не показано. */
  remaining: number;
  /** Ref для невидимого элемента-сторожа после списка (рендерить, только если remaining > 0). */
  sentinelRef: (node: Element | null) => void;
  /** Показать всё сразу (например, по кнопке). */
  showAll: () => void;
}

/**
 * Прогрессивный рендер длинного списка. Когда `resetKey` меняется (новый поиск, другой
 * аккаунт), показ возвращается к первой порции.
 */
export function useIncrementalList<T>(
  items: T[],
  { pageSize = 60, resetKey }: { pageSize?: number; resetKey?: unknown } = {},
): IncrementalList<T> {
  const [limit, setLimit] = useState(pageSize);
  const [lastReset, setLastReset] = useState(resetKey);
  if (!Object.is(lastReset, resetKey)) {
    setLastReset(resetKey);
    setLimit(pageSize);
  }

  const [sentinel, setSentinel] = useState<Element | null>(null);
  const sentinelRef = useCallback((node: Element | null) => setSentinel(node), []);

  const hasMore = items.length > limit;
  useEffect(() => {
    if (!sentinel || !hasMore || typeof IntersectionObserver === "undefined") return;
    // Наблюдатель пересоздаётся после каждой порции: первый колбэк приходит сразу,
    // так что если сторож всё ещё рядом с экраном — дорисуем следующую порцию.
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          setLimit(current => current + pageSize);
        }
      },
      { rootMargin: "800px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [sentinel, hasMore, limit, pageSize]);

  const showAll = useCallback(() => setLimit(Number.MAX_SAFE_INTEGER), []);
  const visible = hasMore ? items.slice(0, limit) : items;
  return { visible, remaining: items.length - visible.length, sentinelRef, showAll };
}
