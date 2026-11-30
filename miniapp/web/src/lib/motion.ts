// Пружины и пресеты анимаций (motion/react). Используйте их вместо «ручных» transition,
// чтобы всё приложение двигалось одинаково.

import type { Transition, Variants } from "motion/react";

export const springs = {
  /** Нажатие кнопки / карточки: быстро и упруго. */
  press: { type: "spring", stiffness: 700, damping: 32, mass: 0.6 },
  /** Короткие перемещения: индикаторы, чипы, переключатели. */
  snappy: { type: "spring", stiffness: 520, damping: 36 },
  /** «Жидкий» индикатор таб-бара и сегментов — с лёгким перелётом. */
  liquid: { type: "spring", stiffness: 380, damping: 28, mass: 0.9 },
  /** Появление элементов, карточки. */
  gentle: { type: "spring", stiffness: 260, damping: 28 },
  /** Игривое появление (успех, бейджи). */
  bouncy: { type: "spring", stiffness: 420, damping: 16 },
  /** Нижний шит. */
  sheet: { type: "spring", stiffness: 420, damping: 40, mass: 0.9 },
  /** Переход между экранами. */
  page: { type: "spring", stiffness: 340, damping: 36, mass: 0.8 },
  /** layout-анимации (shared element). */
  layout: { type: "spring", stiffness: 420, damping: 38 },
} as const satisfies Record<string, Transition>;

export const durations = { fast: 0.12, base: 0.2, slow: 0.32, slower: 0.48 } as const;
export const easeOut = [0.16, 1, 0.3, 1] as const;

/** Появление «лесенкой»: контейнер. */
export const staggerContainer = (stagger = 0.05, delay = 0.02): Variants => ({
  hidden: {},
  show: { transition: { staggerChildren: stagger, delayChildren: delay } },
});

/** Появление «лесенкой»: элемент (подъём + проявление). */
export const riseItem: Variants = {
  hidden: { opacity: 0, y: 18, scale: 0.98 },
  show: { opacity: 1, y: 0, scale: 1, transition: springs.gentle },
};

/** Готовые пропсы для одиночного элемента с задержкой по индексу. */
export function rise(index = 0, step = 0.045) {
  return {
    initial: { opacity: 0, y: 18, scale: 0.98 },
    animate: { opacity: 1, y: 0, scale: 1 },
    transition: { ...springs.gentle, delay: Math.min(index, 12) * step },
  } as const;
}

/** Нажатие: scale 0.97 на пружине. */
export const pressable = {
  whileTap: { scale: 0.97 },
  transition: springs.press,
} as const;
