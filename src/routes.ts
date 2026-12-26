import { lazy } from "react";

/**
 * Тяжёлые страницы грузятся отдельными чанками: стартовый бандл остаётся
 * маленьким, и Каталог появляется быстрее. Когда окно после запуска простаивает,
 * чанки подтягиваются заранее — переход по меню остаётся мгновенным, а обучению
 * не приходится ждать загрузку страницы.
 */
const loaders = {
  account: () => import("./pages/Account"),
  devices: () => import("./pages/Devices"),
  installs: () => import("./pages/Installs"),
  ipaSigning: () => import("./pages/IpaSigning"),
  library: () => import("./pages/IpaLibrary"),
  settings: () => import("./pages/Settings"),
  about: () => import("./pages/About"),
};

export const Account = lazy(loaders.account);
export const Devices = lazy(loaders.devices);
export const Installs = lazy(loaders.installs);
export const IpaSigning = lazy(loaders.ipaSigning);
export const IpaLibrary = lazy(loaders.library);
export const Settings = lazy(loaders.settings);
export const About = lazy(loaders.about);

let preloaded = false;

/** Подгрузить все страницы в фоне. Повторный вызов ничего не делает. */
export function preloadRoutes() {
  if (preloaded) return;
  preloaded = true;
  for (const load of Object.values(loaders)) void load().catch(() => undefined);
}
