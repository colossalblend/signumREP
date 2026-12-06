import { listen } from "@tauri-apps/api/event";
import { useEffect } from "react";
import type { NavigateFunction } from "react-router-dom";
import { openedFileKind } from "./appData";
import { command } from "./tauri";

const OPEN_FILE_EVENT = "signum-open-file";

function isTauri() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/**
 * Файлы, открытые двойным щелчком (ассоциации .signumapp / .imazingapp /
 * .signum): данные приложения — импорт на «Устройствах», .signum — импорт
 * настроек. Пути копит Rust (`file_open`), здесь забираем их при старте и
 * по событию.
 */
export function useOpenedFiles(navigate: NavigateFunction) {
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    let unlisten: (() => void) | undefined;
    const take = async () => {
      try {
        const paths = await command<string[]>("take_opened_files");
        if (!alive) return;
        // Если открыли несколько файлов — показываем последний.
        const path = paths[paths.length - 1];
        if (!path) return;
        const kind = openedFileKind(path);
        if (kind === "app-data") navigate(`/devices?importAppData=${encodeURIComponent(path)}`);
        else if (kind === "settings") navigate(`/settings?importSettings=${encodeURIComponent(path)}`);
      } catch {
        // Не критично: файл можно открыть и через «Импорт».
      }
    };
    void take();
    void listen(OPEN_FILE_EVENT, () => void take())
      .then(fn => {
        if (alive) unlisten = fn;
        else fn();
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      unlisten?.();
    };
  }, [navigate]);
}
