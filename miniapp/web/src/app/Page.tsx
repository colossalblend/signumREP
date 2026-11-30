// Обёртка экрана для анимированных переходов. Направление: глубже — справа,
// назад — слева, между вкладками — мягкое проявление.

import type { Variants } from "motion/react";
import { springs } from "../lib/motion";

export type NavDirection = "push" | "pop" | "tab";

export const pageVariants: Variants = {
  initial: (dir: NavDirection) => (dir === "push" ? { opacity: 0, x: 56 } : dir === "pop" ? { opacity: 0, x: -56 } : { opacity: 0, y: 12, scale: 0.99 }),
  enter: { opacity: 1, x: 0, y: 0, scale: 1, transition: springs.page },
  exit: (dir: NavDirection) => ({
    opacity: 0,
    x: dir === "push" ? -28 : dir === "pop" ? 40 : 0,
    scale: dir === "tab" ? 0.99 : 1,
    transition: { duration: 0.16, ease: [0.4, 0, 1, 1] },
  }),
};

