// Сочный «успех»: лаймовое кольцо, галочка рисуется линией, во все стороны летят капли фруктовых цветов.
//
// <SuccessBurst title="Оплачено" text="Можно устанавливать" />   (показывать условно: {paid && <SuccessBurst …/>})

import { useEffect, useMemo, type ReactNode } from "react";
import { m as motion, useReducedMotion } from "motion/react";
import { haptic } from "../../lib/telegram";
import "./burst.css";

export interface SuccessBurstProps {
  size?: number;
  title?: ReactNode;
  text?: ReactNode;
  /** Вибро-отклик «успех» при появлении. */
  withHaptic?: boolean;
  onDone?: () => void;
}

const COLORS = ["var(--tangerine)", "var(--grapefruit)", "var(--lime)", "var(--sun)", "var(--berry)"];

export function SuccessBurst({ size = 120, title, text, withHaptic = true, onDone }: SuccessBurstProps) {
  const reduce = useReducedMotion();
  const particles = useMemo(
    () =>
      Array.from({ length: 16 }, (_, i) => {
        const a = (i / 16) * Math.PI * 2 + (i % 2 ? 0.2 : -0.1);
        const dist = size * (0.62 + ((i * 37) % 10) / 22);
        return { x: Math.cos(a) * dist, y: Math.sin(a) * dist, s: 5 + ((i * 13) % 7), c: COLORS[i % COLORS.length], d: ((i * 7) % 5) * 0.02 };
      }),
    [size],
  );

  useEffect(() => {
    if (withHaptic) haptic.success();
    const t = window.setTimeout(() => onDone?.(), 1400);
    return () => window.clearTimeout(t);
  }, [withHaptic, onDone]);

  const r = size / 2 - 6;
  return (
    <div className="burst" role="status">
      <div className="burst__stage" style={{ width: size, height: size }}>
        {!reduce &&
          particles.map((p, i) => (
            <motion.span
              key={i}
              className="burst__drop"
              style={{ width: p.s, height: p.s, background: p.c, marginLeft: -p.s / 2, marginTop: -p.s / 2 }}
              initial={{ x: 0, y: 0, scale: 0, opacity: 1 }}
              animate={{ x: p.x, y: p.y, scale: [0, 1.2, 0.6], opacity: [1, 1, 0] }}
              transition={{ duration: 0.9, delay: 0.18 + p.d, ease: [0.16, 1, 0.3, 1] }}
            />
          ))}
        <motion.span
          className="burst__halo"
          initial={reduce ? false : { scale: 0.4, opacity: 0.8 }}
          animate={{ scale: 1.6, opacity: 0 }}
          transition={{ duration: 0.9, delay: 0.12, ease: "easeOut" }}
        />
        <motion.svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} className="burst__svg" initial={reduce ? false : { scale: 0.5, rotate: -30 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 380, damping: 14 }}>
          <defs>
            <radialGradient id="burst-fill" cx="0.35" cy="0.3" r="0.8">
              <stop offset="0" stopColor="#EFFFB0" />
              <stop offset="0.6" stopColor="#C4F03A" />
              <stop offset="1" stopColor="#8DBB12" />
            </radialGradient>
          </defs>
          <circle cx={size / 2} cy={size / 2} r={r} fill="url(#burst-fill)" />
          <ellipse cx={size * 0.38} cy={size * 0.27} rx={size * 0.2} ry={size * 0.08} fill="#fff" opacity="0.4" transform={`rotate(-28 ${size * 0.38} ${size * 0.27})`} />
          <motion.circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#FFF3E6" strokeOpacity="0.6" strokeWidth={3} initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }} />
          <motion.path
            d={`M${size * 0.3} ${size * 0.52} L${size * 0.44} ${size * 0.65} L${size * 0.71} ${size * 0.37}`}
            fill="none"
            stroke="#1A2203"
            strokeWidth={size * 0.085}
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={reduce ? false : { pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 0.45, delay: 0.3, ease: [0.65, 0, 0.35, 1] }}
          />
        </motion.svg>
      </div>
      {title && (
        <motion.h3 className="t-h2 burst__title" initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.35 }}>
          {title}
        </motion.h3>
      )}
      {text && (
        <motion.p className="burst__text" initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.45 }}>
          {text}
        </motion.p>
      )}
    </div>
  );
}
