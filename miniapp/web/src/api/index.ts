// Единая точка входа API. `api` выбирается один раз при старте (initApi() в main.tsx):
//   • мок — если VITE_API_MODE === "mock" ИЛИ режим разработки вне Telegram;
//   • иначе — HTTP-клиент к /api/v1.
// Боевая сборка, открытая вне Telegram, показывает экран «Откройте в Telegram»
// (outsideTelegram) и не грузит демо-данные.
// `export let` — живая привязка ES-модулей: после initApi() все импортёры видят выбранную реализацию.

import { isInTelegram } from "../lib/telegram";
import { httpApi, type Api } from "./client";

export * from "./client";
export type * from "./types";

export const isMockMode: boolean =
  import.meta.env.VITE_API_MODE === "mock" || (import.meta.env.DEV && !isInTelegram());

/** Боевая сборка открыта в обычном браузере: подписанных данных Telegram нет. */
export const outsideTelegram: boolean = !isMockMode && !isInTelegram();

export let api: Api = httpApi;

export async function initApi(): Promise<void> {
  if (!isMockMode) return;
  const mock = await import("./mock");
  api = mock.mockApi;
}
