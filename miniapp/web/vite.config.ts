import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";

// В dev Vite вставляет инлайн-скрипты (HMR, react-refresh) — строгий CSP из index.html их бы заблокировал.
// Поэтому в режиме serve мета-тег CSP вырезается; в сборке он остаётся.
function stripCspInDev(): Plugin {
  return {
    name: "signum-strip-csp-dev",
    apply: "serve",
    transformIndexHtml(html) {
      return html.replace(/<meta\s+http-equiv="Content-Security-Policy"[\s\S]*?\/>/, "");
    },
  };
}

// base './' — сборку можно положить по любому пути (бот отдаёт её как статику).
// `--mode mock` (npm run dev:mock / build:mock) — принудительно демо-данные, даже внутри Telegram.
export default defineConfig(({ mode }) => ({
  base: "./",
  plugins: [react(), stripCspInDev()],
  define: mode === "mock" ? { "import.meta.env.VITE_API_MODE": JSON.stringify("mock") } : {},
  server: {
    host: true,
    port: 5173,
    // Демо-режим читает общий список iPhone из ../server/signum_market/devices.json.
    fs: { allow: [".."] },
    proxy: {
      "/api": { target: "http://127.0.0.1:8080", changeOrigin: false },
    },
  },
  preview: { host: true, port: 4173 },
  // Свой (пустой) PostCSS — иначе Vite подхватит postcss.config.js десктопного приложения из корня репо.
  css: { postcss: { plugins: [] } },
  build: {
    target: ["es2021", "safari15", "chrome100"],
    sourcemap: false,
    cssCodeSplit: true,
    assetsInlineLimit: 0,
    rolldownOptions: {
      output: {
        // Отдельный чанк для React (+router) — кэшируется между релизами мини-аппа. motion
        // сюда не прибит: лёгкое ядро (`m`, AnimatePresence) попадает в общий чанк, а полный
        // набор возможностей (жесты, drag, layout) — в ленивый чанк lib/motionFeatures.ts.
        manualChunks(id: string) {
          if (/[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/.test(id)) return "react";
          return undefined;
        },
      },
    },
  },
}));
