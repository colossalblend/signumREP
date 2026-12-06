// Круглая кнопка-иконка 44×44 (минимальная зона касания). label обязателен — это aria-label.
//
// <IconButton icon={<Share2 />} label="Поделиться" onClick={share} />

import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { m as motion } from "motion/react";
import { haptic } from "../../lib/telegram";
import { springs } from "../../lib/motion";
import "./button.css";

type NativeProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onAnimationStart" | "onDrag" | "onDragStart" | "onDragEnd" | "style" | "children">;

export interface IconButtonProps extends NativeProps {
  icon: ReactNode;
  /** Текст для скринридера и подсказки. */
  label: string;
  variant?: "glass" | "ghost" | "primary" | "danger";
  /** Диаметр в px (зона касания всегда ≥ 44). */
  size?: number;
  /** Бейдж-счётчик в углу. */
  badge?: number;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon, label, variant = "glass", size = 44, badge, className, onClick, type = "button", disabled, ...rest },
  ref,
) {
  return (
    <motion.button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      disabled={disabled}
      className={["icon-btn", `btn--${variant}`, className].filter(Boolean).join(" ")}
      data-refract={variant === "glass" ? "true" : undefined}
      style={{ width: size, height: size }}
      whileTap={disabled ? undefined : { scale: 0.9 }}
      transition={springs.press}
      onClick={(e) => {
        haptic.tap();
        onClick?.(e);
      }}
      {...rest}
    >
      {icon}
      {badge !== undefined && badge > 0 && <span className="icon-btn__badge t-num">{badge > 99 ? "99+" : badge}</span>}
    </motion.button>
  );
});
