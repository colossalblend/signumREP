// Единая точка входа API. `api` выбирается один раз при старте (initApi() в main.tsx):
//   • мок — если VITE_API_MODE === "mock" ИЛИ приложение открыто не в Telegram (нет initData);
//   • иначе — HTTP-клиент к /api/v1.
// `export let` — живая привязка ES-модулей: после initApi() все импортёры видят выбранную реализацию.

import { isInTelegram } from "../lib/telegram";
import { httpApi, type Api } from "./client";

export * from "./client";
export type * from "./types";

export const isMockMode: boolean = import.meta.env.VITE_API_MODE === "mock" || !isInTelegram();

export let api: Api = httpApi;

export async function initApi(): Promise<void> {
  if (!isMockMode) return;
  const mock = await import("./mock");
  api = mock.mockApi;
}
