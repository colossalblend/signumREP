// Мутации с загрузкой на кнопке и тостом: run("key", () => api…, "Готово").
// Ошибка сервера показывается как есть (errorMessage).

import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage } from "../../../api";
import { toast } from "../../../components/ui";
import { haptic } from "../../../lib/telegram";

export function useAction() {
  const [busy, setBusy] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const run = useCallback(async <T,>(key: string, fn: () => Promise<T>, success?: string | ((r: T) => string | undefined)): Promise<T | undefined> => {
    setBusy(key);
    try {
      const res = await fn();
      const text = typeof success === "function" ? success(res) : success;
      if (text) {
        haptic.success();
        toast.success(text);
      }
      return res;
    } catch (e) {
      haptic.error();
      toast.error(errorMessage(e));
      return undefined;
    } finally {
      if (alive.current) setBusy(null);
    }
  }, []);

  return { busy, run };
}
