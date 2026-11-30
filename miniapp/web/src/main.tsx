import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import "@fontsource/unbounded/600.css";
import "@fontsource/unbounded/800.css";
import "@fontsource/manrope/400.css";
import "@fontsource/manrope/500.css";
import "@fontsource/manrope/600.css";
import "@fontsource/manrope/700.css";
import "@fontsource/manrope/800.css";
import "./styles/tokens.css";
import "./styles/base.css";

import { initTelegram, normalizeLaunchHash } from "./lib/telegram";
import { initApi } from "./api";
import { JuicyBackground, LiquidGlassDefs } from "./components/ui";
import App from "./app/App";

// 1) Telegram: ready/expand, тема, безопасные зоны; 2) чистим хэш от параметров запуска —
// HashRouter должен увидеть только маршрут (холодный старт на #/orders/<id> из бота).
initTelegram();
normalizeLaunchHash();

void initApi().then(() => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <LiquidGlassDefs />
      <JuicyBackground />
      <App />
    </StrictMode>,
  );
});
