// Ранний профиль отрисовки для Telegram WebView.
// Он не пытается измерять FPS после старта: такая проба сама создаёт рывок. Вместо
// этого используем стабильные сигналы устройства и сразу выбираем full/lite до
// первого кадра React, чтобы браузеру не пришлось пересобирать слои на ходу.
//
// <html data-performance="full|lite">  — основной переключатель (CSS и useRenderProfile);
// <html data-tier="low">               — самые слабые устройства внутри lite: стекло без
//                                         backdrop-filter вовсе (плотная полупрозрачная
//                                         заливка), фон без пятен, без «лесенок».

type NavigatorWithHints = Navigator & {
  deviceMemory?: number;
  connection?: {
    saveData?: boolean;
    effectiveType?: string;
  };
};

export type PerformanceProfile = "full" | "lite";
export type PerformanceTier = "high" | "average" | "low";

/**
 * Класс производительности, который Telegram для Android дописывает в User-Agent
 * (Bot API 8.0): «Telegram-Android/11.4.2 (Samsung SM-A515F; Android 13; SDK 33; LOW)».
 * Это оценка самого клиента Telegram по железу телефона — надёжнее наших эвристик.
 */
export function telegramPerformanceClass(ua: string): PerformanceTier | null {
  const m = /Telegram-Android\/[^\s]+\s*\([^)]*;\s*(LOW|AVERAGE|HIGH)\s*\)/i.exec(ua);
  if (!m) return null;
  return m[1].toLowerCase() as PerformanceTier;
}

export function detectPerformance(): { profile: PerformanceProfile; tier: PerformanceTier } {
  if (typeof navigator === "undefined" || typeof window === "undefined") return { profile: "full", tier: "high" };
  const nav = navigator as NavigatorWithHints;
  const ua = nav.userAgent;
  const cores = nav.hardwareConcurrency ?? 8;
  const memory = nav.deviceMemory ?? 8;
  const connection = nav.connection;
  const tgClass = telegramPerformanceClass(ua);

  let pressure = 0;
  // Telegram на Android работает во встроенном WebView: полноэкранные
  // backdrop-filter и несколько больших composited-слоёв там особенно дороги.
  if (/Android/i.test(ua)) pressure += 2;
  if (cores <= 4) pressure += 2;
  else if (cores <= 6) pressure += 1;
  if (memory <= 4) pressure += 2;
  if (connection?.saveData) pressure += 3;
  if (connection?.effectiveType === "2g" || connection?.effectiveType === "slow-2g") pressure += 1;
  if (tgClass === "low") pressure += 4;
  else if (tgClass === "average") pressure += 1;

  const profile: PerformanceProfile = pressure >= 2 ? "lite" : "full";
  const low = tgClass === "low" || cores <= 2 || memory <= 2 || !!connection?.saveData || pressure >= 6;
  return { profile, tier: low ? "low" : profile === "lite" ? "average" : "high" };
}

/** Совместимость: только full/lite. */
export function detectPerformanceProfile(): PerformanceProfile {
  return detectPerformance().profile;
}

export function initPerformanceProfile(): PerformanceProfile {
  const { profile, tier } = detectPerformance();
  const root = document.documentElement;
  root.dataset.performance = profile;
  if (tier === "low") root.dataset.tier = "low";

  // Это именно пользовательское системное предпочтение, поэтому оно сильнее
  // нашего профиля производительности и отключает движение целиком.
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
    root.dataset.motion = "reduce";
  }
  return profile;
}

export function isLitePerformance(): boolean {
  return typeof document !== "undefined" && document.documentElement.dataset.performance === "lite";
}

export function isLowTier(): boolean {
  return typeof document !== "undefined" && document.documentElement.dataset.tier === "low";
}
