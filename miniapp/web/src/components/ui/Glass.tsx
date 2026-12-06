// <Glass> — примитив «жидкого стекла». Слои (снизу вверх):
//   1. только у парящего стекла (float/chrome): backdrop-filter: [url(#lg-refract…) в Chromium]
//      blur() saturate() — преломление/матовость фона;
//   2. тонировка (tint) + лёгкий градиент цвета;
//   3. внутренняя тень снизу (толщина стекла);
//   4. ::before — градиентная кромка через mask-composite;
//   5. ::after — верхний блик + блик под пальцем/курсором (interactive).
//
// <Glass as="section" radius="xl" intensity="strong" tint="tangerine" interactive>…</Glass>

import { forwardRef, useCallback, type CSSProperties, type ElementType, type HTMLAttributes, type PointerEvent, type ReactNode } from "react";
import { m as motion } from "motion/react";
import "./glass.css";

export type GlassTint = "neutral" | "tangerine" | "grapefruit" | "lime" | "sun" | "plum" | "ink";
export type GlassIntensity = "soft" | "regular" | "strong";
export type RadiusToken = "xs" | "sm" | "md" | "lg" | "xl" | "2xl" | "pill";

export interface GlassOwnProps {
  /** Тег или компонент-обёртка. По умолчанию div. */
  as?: ElementType;
  /** Токен скругления или число в px. По умолчанию "lg" (22px). */
  radius?: RadiusToken | number;
  /** Сила эффекта: soft — лёгкая матовость, strong — плотное стекло (таб-бар, шиты). */
  intensity?: GlassIntensity;
  /** Цветной оттенок стекла. */
  tint?: GlassTint;
  /** Блик следует за пальцем/курсором. */
  interactive?: boolean;
  /** SVG-преломление (только Chromium, только у парящего стекла — см. float). */
  refract?: boolean;
  /**
   * «Парящее» стекло: под ним прокручивается настоящий контент (фиксированные панели,
   * всплывающие плашки). Только такое стекло получает backdrop-filter — у лежащего в
   * потоке страницы под ним неподвижный градиентный фон, и размытие там лишь тратит GPU.
   */
  float?: boolean;
  /** Без тени под стеклом (для вложенных элементов). */
  flat?: boolean;
  children?: ReactNode;
}

/** Частые пропсы для `as`-элементов/компонентов (button, a, Link, NavLink) — прокидываются как есть. */
interface PassThroughProps {
  type?: "button" | "submit" | "reset";
  disabled?: boolean;
  href?: string;
  target?: string;
  rel?: string;
  to?: string;
  end?: boolean;
  replace?: boolean;
}

export type GlassProps = GlassOwnProps & PassThroughProps & HTMLAttributes<HTMLElement>;

function radiusValue(r: GlassProps["radius"]): string {
  if (typeof r === "number") return `${r}px`;
  return `var(--r-${r ?? "lg"})`;
}

export const Glass = forwardRef<HTMLElement, GlassProps>(function Glass(
  { as: Tag = "div", radius = "lg", intensity = "regular", tint = "neutral", interactive = false, refract = true, float = false, flat = false, className, style, children, onPointerMove, onPointerLeave, ...rest },
  ref,
) {
  const handleMove = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      (onPointerMove as ((e: PointerEvent<HTMLElement>) => void) | undefined)?.(e);
      if (!interactive) return;
      const el = e.currentTarget;
      const r = el.getBoundingClientRect();
      el.style.setProperty("--lx", `${((e.clientX - r.left) / r.width) * 100}%`);
      el.style.setProperty("--ly", `${((e.clientY - r.top) / r.height) * 100}%`);
    },
    [interactive, onPointerMove],
  );
  const handleLeave = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      (onPointerLeave as ((e: PointerEvent<HTMLElement>) => void) | undefined)?.(e);
      if (!interactive) return;
      e.currentTarget.style.removeProperty("--lx");
      e.currentTarget.style.removeProperty("--ly");
    },
    [interactive, onPointerLeave],
  );

  const cls = ["glass", `glass--${intensity}`, `glass--tint-${tint}`, interactive && "glass--interactive", float && "glass--float", flat && "glass--flat", className]
    .filter(Boolean)
    .join(" ");

  return (
    <Tag
      ref={ref}
      className={cls}
      data-refract={refract ? "true" : undefined}
      style={{ "--glass-radius": radiusValue(radius), ...(style as CSSProperties) } as CSSProperties}
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
      {...rest}
    >
      {children}
    </Tag>
  );
});

/** Glass, умеющий анимироваться (motion): <MotionGlass layout initial={…} animate={…} />. */
export const MotionGlass = motion.create(Glass);

/** Классы стекла для своих элементов (например, motion.div): className={glassClass({ intensity: "strong" })}. */
export function glassClass(opts: { intensity?: GlassIntensity; tint?: GlassTint; interactive?: boolean; float?: boolean; flat?: boolean } = {}): string {
  return ["glass", `glass--${opts.intensity ?? "regular"}`, `glass--tint-${opts.tint ?? "neutral"}`, opts.interactive && "glass--interactive", opts.float && "glass--float", opts.flat && "glass--flat"]
    .filter(Boolean)
    .join(" ");
}
