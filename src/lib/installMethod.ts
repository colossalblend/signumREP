// Выбор способа установки «USB/Wi-Fi или Wi-Fi сервер» в момент установки.
// Модуль намеренно без зависимий от tauri.ts: он используется и командным
// шлюзом (перехват enqueue-команд), и диалогом выбора.

export type InstallMethod = "usb" | "server";
export type InstallMode = "normal" | "3u";

export interface InstallChoice {
  method: InstallMethod;
  mode: InstallMode;
}

export type InstallSource = "catalog" | "local" | "signing";
type Listener = (source: InstallSource | null) => void;

let listener: Listener | null = null;
let resolver: ((choice: InstallChoice | null) => void) | null = null;

/**
 * Показывает диалог выбора способа установки и ждёт решения пользователя.
 * Второй вызок, пока диалог открыт, не создаёт новый диалог.
 */
export function pickInstallMethod(source: InstallSource): Promise<InstallChoice | null> {
  if (resolver) {
    return Promise.resolve(null);
  }
  return new Promise(resolve => {
    resolver = resolve;
    listener?.(source);
  });
}

/** Пользователь сделал выбор (null = закрыл диалог — установка отменена). */
export function resolveInstallMethod(method: InstallMethod | null, mode: InstallMode = "normal") {
  const resolve = resolver;
  resolver = null;
  listener?.(null);
  resolve?.(method ? { method, mode: method === "server" ? "normal" : mode } : null);
}

export function isInstallMethodPicking() {
  return resolver !== null;
}

export function setInstallMethodListener(l: Listener | null) {
  listener = l;
}
