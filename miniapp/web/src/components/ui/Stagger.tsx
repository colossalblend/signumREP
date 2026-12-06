// Появление «лесенкой». Контейнер раздаёт задержки детям-StaggerItem.
//
// <Stagger className="stack">{items.map((x) => <StaggerItem key={x.id}>…</StaggerItem>)}</Stagger>
// Или точечно: <motion.div {...rise(i)} />  (см. lib/motion.ts)

import type { ReactNode } from "react";
import { m as motion, useReducedMotion, type HTMLMotionProps } from "motion/react";
import { riseItem, staggerContainer } from "../../lib/motion";

export interface StaggerProps extends Omit<HTMLMotionProps<"div">, "variants" | "initial" | "animate"> {
  children: ReactNode;
  /** Шаг между детьми, с. */
  step?: number;
  delay?: number;
  as?: "div" | "ul" | "ol" | "section";
}

export function Stagger({ children, step = 0.05, delay = 0.03, as = "div", ...rest }: StaggerProps) {
  const reduce = useReducedMotion();
  const Comp = motion[as] as typeof motion.div;
  return (
    <Comp variants={staggerContainer(step, delay)} initial={reduce ? false : "hidden"} animate="show" {...rest}>
      {children}
    </Comp>
  );
}

export interface StaggerItemProps extends Omit<HTMLMotionProps<"div">, "variants"> {
  children: ReactNode;
  as?: "div" | "li" | "section" | "article";
}

export function StaggerItem({ children, as = "div", ...rest }: StaggerItemProps) {
  const Comp = motion[as] as typeof motion.div;
  return (
    <Comp variants={riseItem} {...rest}>
      {children}
    </Comp>
  );
}
