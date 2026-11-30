/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "mock" — всегда демо-данные (npm run dev:mock). Иначе мок включается только вне Telegram. */
  readonly VITE_API_MODE?: "mock" | "http";
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
