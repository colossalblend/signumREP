// «Жидкое» нажатие для любых motion-элементов: сжатие с лёгким растеканием вширь,
// вибро-отклик на касание. Для удержания (hold) — дольше и мягче.
//
// const press = useLiquidPress();  <motion.div {...press}>…</motion.div>
// const hold = useLiquidPress({ hold: true, haptic: "soft" });

import { useMemo } from "react";
import { useReducedMotion } from "motion/react";
import { haptic as h } from "../../lib/telegram";

export interface LiquidPressOptions {
  /** Сила сжатия: 0.97 по умолчанию. */
  scale?: number;
  /** Режим удержания: сильнее и медленнее (для «зажми, чтобы показать»). */
  hold?: boolean;
  haptic?: "tap" | "soft" | "press" | false;
}

export function useLiquidPress({ scale = 0.97, hold = false, haptic = "tap" }: LiquidPressOptions = {}) {
  const reduce = useReducedMotion();
  return useMemo(() => {
    const s = hold ? scale - 0.03 : scale;
    return {
      whileTap: reduce ? { opacity: 0.85 } : { scaleX: s + (1 - s) * 0.35, scaleY: s, transition: { type: "spring" as const, stiffness: hold ? 260 : 600, damping: hold ? 18 : 28 } },
      transition: { type: "spring" as const, stiffness: 500, damping: 15, mass: 0.7 },
      onPointerDown: () => {
        if (haptic) h[haptic]();
      },
    };
  }, [scale, hold, haptic, reduce]);
}
