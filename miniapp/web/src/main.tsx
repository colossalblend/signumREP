import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

// Шрифты: только кириллица, латиница и latin-ext (там знак ₽). Греческий, вьетнамский и
// cyrillic-ext в интерфейсе не встречаются — их @font-face только раздували CSS первого экрана.
import "@fontsource/unbounded/cyrillic-600.css";
import "@fontsource/unbounded/latin-600.css";
import "@fontsource/unbounded/latin-ext-600.css";
import "@fontsource/unbounded/cyrillic-800.css";
import "@fontsource/unbounded/latin-800.css";
import "@fontsource/unbounded/latin-ext-800.css";
import "@fontsource/manrope/cyrillic-500.css";
import "@fontsource/manrope/latin-500.css";
import "@fontsource/manrope/latin-ext-500.css";
import "@fontsource/manrope/cyrillic-600.css";
import "@fontsource/manrope/latin-600.css";
import "@fontsource/manrope/latin-ext-600.css";
import "@fontsource/manrope/cyrillic-700.css";
import "@fontsource/manrope/latin-700.css";
import "@fontsource/manrope/latin-ext-700.css";
import "@fontsource/manrope/cyrillic-800.css";
import "@fontsource/manrope/latin-800.css";
import "@fontsource/manrope/latin-ext-800.css";
import "./styles/tokens.css";
import "./styles/base.css";

import { initTelegram, normalizeLaunchHash, waitForTelegramSdk } from "./lib/telegram";
import { initPerformanceProfile } from "./lib/performance";
import { JuicyBackground, LiquidGlassDefs } from "./components/ui";

// Ставим data-performance до первого кадра React: иначе WebView сначала создаст
// тяжёлые полноэкранные слои, а затем тут же уничтожит их, что видно как рывок.
initPerformanceProfile();

/*
 * SDK Telegram теперь грузится с defer (index.html), а не блокирующим синхронным тегом —
 * это убирает задержку первой отрисовки, но значит, что window.Telegram.WebApp может быть
 * ещё не готов в момент выполнения этого модуля. Ждём его (с коротким таймаутом — см.
 * waitForTelegramSdk в lib/telegram.ts) и только после этого:
 *   1) initTelegram()/normalizeLaunchHash() — сами читают window.Telegram;
 *   2) импортируем ./app/App — он тянет MeProvider → ../api, а там isInTelegram()/
 *      outsideTelegram вычисляются ОДИН РАЗ при первом импорте модуля. Импортируя App
 *      только теперь, а не статически в начале файла, не даём этой проверке отработать
 *      раньше срока и ошибочно решить, что боевая сборка открыта вне Telegram.
 */
void waitForTelegramSdk().then(async () => {
  initTelegram();
  normalizeLaunchHash();
  const [{ initApi }, { default: App }] = await Promise.all([import("./api"), import("./app/App")]);
  await initApi();
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <LiquidGlassDefs />
      <JuicyBackground />
      <App />
    </StrictMode>,
  );
});
