// Плавный счётчик: от прежнего значения к новому (при монтировании — от 0).
//
// <AnimatedNumber value={1280} />  <AnimatedNumber value={balance} format={(n) => formatStars(n)} />

import { useEffect, useRef, useState } from "react";
import { animate, useReducedMotion } from "motion/react";
import { formatNumber } from "../../lib/format";

export interface AnimatedNumberProps {
  value: number;
  format?: (n: number) => string;
  /** Секунды. */
  duration?: number;
  /** Начинать с 0 при первом показе. */
  fromZero?: boolean;
  className?: string;
}

export function AnimatedNumber({ value, format = formatNumber, duration = 0.9, fromZero = true, className = "" }: AnimatedNumberProps) {
  const reduce = useReducedMotion();
  const [display, setDisplay] = useState(() => (fromZero && !reduce ? 0 : value));
  const from = useRef(display);
  useEffect(() => {
    if (reduce) {
      setDisplay(value);
      from.current = value;
      return;
    }
    const controls = animate(from.current, value, {
      duration,
      ease: [0.16, 1, 0.3, 1],
      onUpdate: (v) => {
        from.current = v;
        setDisplay(v);
      },
    });
    return () => controls.stop();
  }, [value, duration, reduce]);
  return (
    <span className={`t-num ${className}`} aria-label={format(value)}>
      <span aria-hidden="true">{format(Math.round(display))}</span>
    </span>
  );
}
