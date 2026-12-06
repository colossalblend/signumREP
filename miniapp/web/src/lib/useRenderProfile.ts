// Реакт-обёртка над профилем производительности.
//
// Значение ставится один раз в main.tsx до первого кадра и больше не меняется,
// поэтому здесь достаточно useState с ленивым инициализатором: ни подписки,
// ни эффекта не нужно, и нет лишнего рендера после монтирования.

import { useState } from "react";
import { isLitePerformance } from "./performance";

export interface RenderProfile {
  /** Слабое устройство или Android WebView: сложные эффекты нужно урезать. */
  lite: boolean;
  /** Задержка «лесенки» для элемента списка; в lite всегда 0. */
  stagger: (index: number, step?: number, max?: number) => number;
}

export function useRenderProfile(): RenderProfile {
  const [lite] = useState(isLitePerformance);
  return {
    lite,
    stagger: (index, step = 0.035, max = 10) => (lite ? 0 : Math.min(index, max) * step),
  };
}
