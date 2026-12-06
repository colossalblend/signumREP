// Чип-фильтр (toggle). <Chip selected={cat === "finance"} onClick={…} count={4}>Финансы</Chip>

import type { ButtonHTMLAttributes, ReactNode } from "react";
import { m as motion } from "motion/react";
import { haptic } from "../../lib/telegram";
import { springs } from "../../lib/motion";
import "./badges.css";

type Native = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onAnimationStart" | "onDrag" | "onDragStart" | "onDragEnd" | "style">;

export interface ChipProps extends Native {
  selected?: boolean;
  icon?: ReactNode;
  count?: number;
}

export function Chip({ selected = false, icon, count, children, className = "", onClick, ...rest }: ChipProps) {
  return (
    <motion.button
      type="button"
      aria-pressed={selected}
      className={`chip ${selected ? "is-selected" : ""} ${className}`}
      whileTap={{ scale: 0.94 }}
      transition={springs.press}
      onClick={(e) => {
        haptic.select();
        onClick?.(e);
      }}
      {...rest}
    >
      {icon && <span className="chip__icon">{icon}</span>}
      <span>{children}</span>
      {count !== undefined && <span className="chip__count t-num">{count}</span>}
    </motion.button>
  );
}
