// Кнопки. primary — сочная мандариновая заливка с глянцем; glass — стекло; ghost — прозрачная;
// danger / success — для необратимых и позитивных действий.
//
// <GlassButton variant="primary" size="lg" block loading={busy} icon={<Wallet />} onClick={pay}>Оплатить</GlassButton>

import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { m as motion, type HTMLMotionProps } from "motion/react";
import { haptic } from "../../lib/telegram";
import { springs } from "../../lib/motion";
import { Spinner } from "./Spinner";
import "./button.css";

export type ButtonVariant = "primary" | "glass" | "ghost" | "danger" | "success";
export type ButtonSize = "sm" | "md" | "lg";
export type HapticKind = "tap" | "press" | "heavy" | "select" | false;

type NativeProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onAnimationStart" | "onDrag" | "onDragStart" | "onDragEnd" | "style">;

export interface GlassButtonProps extends NativeProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** На всю ширину. */
  block?: boolean;
  /** Показывает спиннер и блокирует нажатия (ширина кнопки не прыгает). */
  loading?: boolean;
  /** Иконка слева (lucide-react, размер подставится сам). */
  icon?: ReactNode;
  /** Иконка справа. */
  iconRight?: ReactNode;
  /** Вибро-отклик при нажатии. По умолчанию: primary/danger — "press", остальные — "tap". */
  haptic?: HapticKind;
  style?: HTMLMotionProps<"button">["style"];
}

export const GlassButton = forwardRef<HTMLButtonElement, GlassButtonProps>(function GlassButton(
  { variant = "primary", size = "md", block, loading = false, icon, iconRight, haptic: hapticKind, disabled, className, children, onClick, type = "button", ...rest },
  ref,
) {
  const kind: HapticKind = hapticKind ?? (variant === "primary" || variant === "danger" ? "press" : "tap");
  const inactive = disabled || loading;
  const cls = ["btn", `btn--${variant}`, `btn--${size}`, block && "btn--block", loading && "is-loading", !children && "btn--icon-only", className]
    .filter(Boolean)
    .join(" ");
  return (
    <motion.button
      ref={ref}
      type={type}
      className={cls}
      disabled={inactive}
      aria-busy={loading || undefined}
      data-refract={variant === "glass" ? "true" : undefined}
      whileTap={inactive ? undefined : { scale: 0.97 }}
      transition={springs.press}
      onClick={(e) => {
        if (inactive) return;
        if (kind) haptic[kind]();
        onClick?.(e);
      }}
      {...rest}
    >
      <span className="btn__content">
        {icon && <span className="btn__icon">{icon}</span>}
        {children && <span className="btn__label">{children}</span>}
        {iconRight && <span className="btn__icon">{iconRight}</span>}
      </span>
      {loading && (
        <span className="btn__spinner">
          <Spinner size={size === "sm" ? 16 : 20} />
        </span>
      )}
    </motion.button>
  );
});
