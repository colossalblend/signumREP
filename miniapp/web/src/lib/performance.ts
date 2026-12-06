// Ранний профиль отрисовки для Telegram WebView.
// Он не пытается измерять FPS после старта: такая проба сама создаёт рывок. Вместо
// этого используем стабильные сигналы устройства и сразу выбираем full/lite до
// первого кадра React, чтобы браузеру не пришлось пересобирать слои на ходу.

type NavigatorWithHints = Navigator & {
  deviceMemory?: number;
  connection?: {
    saveData?: boolean;
    effectiveType?: string;
  };
};

export type PerformanceProfile = "full" | "lite";

export function detectPerformanceProfile(): PerformanceProfile {
  if (typeof navigator === "undefined" || typeof window === "undefined") return "full";
  const nav = navigator as NavigatorWithHints;
  const ua = nav.userAgent;
  const cores = nav.hardwareConcurrency ?? 8;
  const memory = nav.deviceMemory ?? 8;
  const connection = nav.connection;

  let pressure = 0;
  // Telegram на Android работает во встроенном WebView: полноэкранные
  // backdrop-filter и несколько больших composited-слоёв там особенно дороги.
  if (/Android/i.test(ua)) pressure += 2;
  if (cores <= 4) pressure += 2;
  else if (cores <= 6) pressure += 1;
  if (memory <= 4) pressure += 2;
  if (connection?.saveData) pressure += 3;
  if (connection?.effectiveType === "2g" || connection?.effectiveType === "slow-2g") pressure += 1;

  return pressure >= 2 ? "lite" : "full";
}

export function initPerformanceProfile(): PerformanceProfile {
  const profile = detectPerformanceProfile();
  const root = document.documentElement;
  root.dataset.performance = profile;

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
