import { Effect, getCurrentWindow } from "@tauri-apps/api/window";
import type { AppSettings } from "../types";
import { applyUiFont } from "./uiFont";
import { ACCENT_VAR_NAMES, BRAND_ACCENT, deriveAccent, normalizeHex } from "./accent";

export type ResolvedTheme = "light" | "dark";
export type Design = "default" | "win11";
/** Чем закрашен фон окна в дизайне Windows 11. */
export type Backdrop = "mica" | "solid";

type AppearanceSettings = Pick<
  AppSettings,
  | "theme"
  | "lite_design"
  | "lite_static_loaders"
  | "lite_reduce_motion"
  | "lite_simple_scrolling"
  | "lite_disable_blur"
  | "lite_disable_shadows"
  | "lite_flat_backgrounds"
> & Partial<Pick<AppSettings, "design" | "accent" | "ui_font" | "logo_animation" | "panel_animation">>;

/**
 * Снимок оформления для public/appearance-boot.js: тот применяет его до
 * первой отрисовки, чтобы при запуске не мелькала тёмная тема у тех, кто
 * выбрал светлую, и прежний акцент вместо выбранного.
 */
const SNAPSHOT_KEY = "signum.appearance.v1";

interface AppearanceSnapshot {
  theme: AppSettings["theme"];
  design: Design;
  classes: string[];
  vars: Record<string, string>;
}

let systemListener: ((event: MediaQueryListEvent) => void) | null = null;
let currentSettings: AppearanceSettings | null = null;

export function resolveTheme(theme: AppSettings["theme"]): ResolvedTheme {
  if (theme === "light") return "light";
  if (theme === "dark") return "dark";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function resolveDesign(design: string | undefined | null): Design {
  return design === "win11" ? "win11" : "default";
}

function updateThemeColor(resolved: ResolvedTheme, design: Design) {
  const color = design === "win11"
    ? (resolved === "dark" ? "#202020" : "#f3f3f3")
    : (resolved === "dark" ? "#0f1420" : "#f4f6fb");
  document.querySelectorAll('meta[name="theme-color"]').forEach(meta => meta.setAttribute("content", color));
}

/**
 * Переменные акцента для `<html style>`.
 *
 * Основной дизайн с фирменным цветом не задаёт ничего — действуют значения
 * index.css. В Windows 11 акцент ведёт себя как в самой Windows: в тёмной
 * теме заливки светлые с чёрным текстом, в светлой — тёмные с белым, поэтому
 * brand-* переназначаются на оттенки своей темы.
 */
export function accentVars(design: Design, resolved: ResolvedTheme, accent: string | null | undefined): Record<string, string> {
  const hex = normalizeHex(accent);
  if (design === "default") return hex ? deriveAccent(hex).vars : {};
  const vars = { ...deriveAccent(hex ?? BRAND_ACCENT).vars };
  if (resolved === "dark") {
    const fill = vars["--win-accent-dark"];
    const text = vars["--win-accent-text-dark"];
    Object.assign(vars, {
      "--brand-300": text,
      "--brand-400": fill,
      "--brand-600": fill,
      "--brand-grad-soft": fill,
      "--brand-500": fill,
      "--accent-fill": fill,
      "--brand-grad-from": fill,
      "--brand-grad-to": fill,
      "--on-accent": "0 0 0",
    });
  } else {
    const fill = vars["--win-accent-light"];
    const text = vars["--win-accent-text-light"];
    Object.assign(vars, {
      "--brand-500": fill,
      "--brand-600": fill,
      "--brand-ink": text,
      "--brand-grad-soft": fill,
      "--brand-ink-soft": text,
      "--brand-ink-lilac": text,
      "--accent-fill": fill,
      "--brand-grad-from": fill,
      "--brand-grad-to": fill,
      "--on-accent": "255 255 255",
    });
  }
  return vars;
}

const LOGO_VAR_NAMES = ["--logo-on", "--logo-from", "--logo-mid", "--logo-to"];

/**
 * Иконка Signum в цвет выбранного акцента (SignumLogo). Без акцента — пусто:
 * остаётся исходная картинка. Оттенки берём из deriveAccent напрямую, а не из
 * --brand-*, которые Windows 11 переназначает на заливки своей темы.
 */
function logoVars(accent: string | null | undefined): Record<string, string> {
  const hex = normalizeHex(accent);
  if (!hex) return {};
  const derived = deriveAccent(hex).vars;
  return {
    "--logo-on": "1",
    "--logo-from": derived["--brand-400"],
    "--logo-mid": derived["--brand-500"],
    "--logo-to": derived["--brand-600"],
  };
}

export function applyAppearance(settings: AppearanceSettings) {
  currentSettings = settings;
  const resolved = resolveTheme(settings.theme);
  const design = resolveDesign(settings.design);
  const root = document.documentElement;

  root.classList.toggle("dark", resolved === "dark");
  root.classList.toggle("light", resolved === "light");
  const lite = settings.lite_design === true;
  root.classList.toggle("lite", lite);
  root.classList.toggle("static-logo", settings.logo_animation === false);
  root.classList.toggle("static-panels", settings.panel_animation === false);
  root.classList.toggle("lite-static-loaders", lite && settings.lite_static_loaders !== false);
  root.classList.toggle("lite-reduce-motion", lite && settings.lite_reduce_motion !== false);
  root.classList.toggle("lite-simple-scrolling", lite && settings.lite_simple_scrolling !== false);
  root.classList.toggle("lite-disable-blur", lite && settings.lite_disable_blur !== false);
  root.classList.toggle("lite-disable-shadows", lite && settings.lite_disable_shadows !== false);
  // Плоские фоны перекрашивают поверхности в цвета основного дизайна; у
  // Windows 11 фоны и так сплошные (Mica отключает «Без размытия»).
  root.classList.toggle("lite-flat-backgrounds", lite && settings.lite_flat_backgrounds !== false && design === "default");
  root.dataset.design = design;
  applyUiFont(settings.ui_font);
  root.style.colorScheme = resolved;
  updateThemeColor(resolved, design);

  const vars = { ...accentVars(design, resolved, settings.accent), ...logoVars(settings.accent) };
  for (const name of [...ACCENT_VAR_NAMES, ...LOGO_VAR_NAMES]) {
    if (!(name in vars)) root.style.removeProperty(name);
  }
  for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value);

  saveSnapshot({
    theme: settings.theme,
    design,
    classes: Array.from(root.classList).filter(c => c === "lite" || c.startsWith("lite-") || c === "static-logo" || c === "static-panels"),
    vars,
  });

  void syncWindowBackdrop(design, resolved, settings);

  if (systemListener) {
    window
      .matchMedia("(prefers-color-scheme: dark)")
      .removeEventListener("change", systemListener);
    systemListener = null;
  }

  if (settings.theme === "system") {
    systemListener = () => {
      if (currentSettings) {
        applyAppearance(currentSettings);
      }
    };
    window
      .matchMedia("(prefers-color-scheme: dark)")
      .addEventListener("change", systemListener);
  }
}

function saveSnapshot(snapshot: AppearanceSnapshot) {
  try {
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(snapshot));
  } catch {
    // Хранилище недоступно — просто будет короткая вспышка прежней темы.
  }
}

// ------------------------------------------------------------ Mica ---

const BACKDROP_EVENT = "signum:backdrop";
let backdropSeq = 0;
let effectsApplied = false;
let themeForced = false;
let reducedTransparencyListener: (() => void) | null = null;

function isTauri() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

type UaData = {
  platform?: string;
  getHighEntropyValues?: (hints: string[]) => Promise<{ platformVersion?: string }>;
};

/**
 * Windows 11 и новее. По User-Agent Windows 10 и 11 не различить, но WebView2
 * (Chromium) отдаёт версию платформы: 13 и выше — Windows 11.
 */
async function isWindows11(): Promise<boolean> {
  const ua = (navigator as Navigator & { userAgentData?: UaData }).userAgentData;
  if (!ua?.getHighEntropyValues || !/windows/i.test(ua.platform ?? "")) return false;
  try {
    const { platformVersion } = await ua.getHighEntropyValues(["platformVersion"]);
    return Number.parseInt(platformVersion ?? "0", 10) >= 13;
  } catch {
    return false;
  }
}

export function currentBackdrop(): Backdrop {
  return document.documentElement.dataset.backdrop === "mica" ? "mica" : "solid";
}

/** Подписка на смену фона окна (Mica включилась или откатилась на сплошной). */
export function onBackdropChange(listener: (backdrop: Backdrop) => void): () => void {
  const handler = () => listener(currentBackdrop());
  window.addEventListener(BACKDROP_EVENT, handler);
  return () => window.removeEventListener(BACKDROP_EVENT, handler);
}

function setBackdrop(backdrop: Backdrop) {
  const root = document.documentElement;
  if (root.dataset.backdrop === backdrop) return;
  root.dataset.backdrop = backdrop;
  window.dispatchEvent(new Event(BACKDROP_EVENT));
}

/**
 * Настоящая Mica под окном в дизайне Windows 11.
 *
 * Работает только в Windows 11: окно на Windows создаётся прозрачным
 * (tauri.windows.conf.json), и пока страница непрозрачна, этого не видно.
 * Страница становится прозрачной (data-backdrop="mica") только после того,
 * как эффект применён. На Windows 10, macOS и Linux, при «Упрощённом
 * оформлении без размытия» и при выключенных «Эффектах прозрачности» Windows
 * остаётся сплошной фон Fluent (Solid Background Base).
 */
async function syncWindowBackdrop(design: Design, resolved: ResolvedTheme, settings: AppearanceSettings) {
  const seq = ++backdropSeq;
  const reduceTransparency = window.matchMedia("(prefers-reduced-transparency: reduce)");
  if (!reducedTransparencyListener) {
    reducedTransparencyListener = () => {
      if (currentSettings) applyAppearance(currentSettings);
    };
    reduceTransparency.addEventListener?.("change", reducedTransparencyListener);
  }
  const liteSolid = settings.lite_design && settings.lite_disable_blur !== false;
  const wantMica = design === "win11" && !liteSolid && !reduceTransparency.matches && isTauri() && await isWindows11();
  if (seq !== backdropSeq) return;

  if (!isTauri()) {
    setBackdrop("solid");
    return;
  }
  const win = getCurrentWindow();
  try {
    if (wantMica) {
      // Оттенок Mica следует теме окна, а не теме страницы: выравниваем.
      await win.setTheme(settings.theme === "system" ? null : resolved);
      themeForced = settings.theme !== "system";
      await win.setEffects({ effects: [Effect.Mica] });
      effectsApplied = true;
      if (seq === backdropSeq) setBackdrop("mica");
    } else {
      setBackdrop("solid");
      if (effectsApplied) {
        effectsApplied = false;
        await win.clearEffects();
      }
      if (themeForced) {
        themeForced = false;
        await win.setTheme(null);
      }
    }
  } catch {
    if (seq === backdropSeq) setBackdrop("solid");
  }
}
