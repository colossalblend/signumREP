// Пустое состояние: собственная SVG-иллюстрация «сочных» фруктов + заголовок, текст, действие.
//
// <EmptyState art="orders" title="Заказов пока нет" text="Купленные установки появятся здесь." action={<GlassButton …/>} />

import { useId, type ReactNode } from "react";
import { m as motion, useReducedMotion } from "motion/react";
import { springs } from "../../lib/motion";
import "./empty.css";

export type EmptyArt = "orders" | "search" | "seller" | "lock" | "soon" | "key" | "error";

export interface EmptyStateProps {
  art?: EmptyArt;
  title: ReactNode;
  text?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
}

/** Долька цитруса: кожура, мякоть, перегородки. */
function Slice({ cx, cy, r, rind, id }: { cx: number; cy: number; r: number; rind: string; flesh?: string; id: string }) {
  const segs = 8;
  return (
    <g>
      <circle cx={cx} cy={cy} r={r} fill={rind} />
      <circle cx={cx} cy={cy} r={r * 0.86} fill="#FFF3E6" opacity="0.92" />
      <circle cx={cx} cy={cy} r={r * 0.8} fill={`url(#${id})`} />
      {Array.from({ length: segs }, (_, i) => {
        const a = (i / segs) * Math.PI * 2;
        return (
          <line
            key={i}
            x1={cx + Math.cos(a) * r * 0.12}
            y1={cy + Math.sin(a) * r * 0.12}
            x2={cx + Math.cos(a) * r * 0.78}
            y2={cy + Math.sin(a) * r * 0.78}
            stroke="#FFF3E6"
            strokeOpacity="0.75"
            strokeWidth={Math.max(1.2, r * 0.06)}
            strokeLinecap="round"
          />
        );
      })}
      <circle cx={cx} cy={cy} r={r * 0.1} fill="#FFF3E6" opacity="0.9" />
      <ellipse cx={cx - r * 0.35} cy={cy - r * 0.42} rx={r * 0.28} ry={r * 0.12} fill="#fff" opacity="0.35" transform={`rotate(-30 ${cx - r * 0.35} ${cy - r * 0.42})`} />
    </g>
  );
}

function Art({ art }: { art: EmptyArt }) {
  const uid = useId().replace(/:/g, "");
  const g = (n: string) => `${n}-${uid}`;
  const defs = (
    <defs>
      <radialGradient id={g("tan")} cx="0.4" cy="0.35" r="0.75">
        <stop offset="0" stopColor="#FFB36B" />
        <stop offset="1" stopColor="#FF6A2B" />
      </radialGradient>
      <radialGradient id={g("gra")} cx="0.4" cy="0.35" r="0.75">
        <stop offset="0" stopColor="#FF8FA8" />
        <stop offset="1" stopColor="#FF3F6C" />
      </radialGradient>
      <radialGradient id={g("lim")} cx="0.4" cy="0.35" r="0.75">
        <stop offset="0" stopColor="#E6FF9A" />
        <stop offset="1" stopColor="#A8D61E" />
      </radialGradient>
      <linearGradient id={g("glass")} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#FFF3E6" stopOpacity="0.32" />
        <stop offset="1" stopColor="#FFF3E6" stopOpacity="0.08" />
      </linearGradient>
      <linearGradient id={g("rim")} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#FFF3E6" stopOpacity="0.9" />
        <stop offset="0.5" stopColor="#FFF3E6" stopOpacity="0.15" />
        <stop offset="1" stopColor="#FFF3E6" stopOpacity="0.5" />
      </linearGradient>
      <linearGradient id={g("sun")} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#FFE07A" />
        <stop offset="1" stopColor="#FF8A3D" />
      </linearGradient>
    </defs>
  );
  const glassCard = (x: number, y: number, w: number, h: number, r = 14) => (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={r} fill={`url(#${g("glass")})`} />
      <rect x={x + 0.75} y={y + 0.75} width={w - 1.5} height={h - 1.5} rx={r - 0.75} fill="none" stroke={`url(#${g("rim")})`} strokeWidth="1.5" />
    </g>
  );

  switch (art) {
    case "orders":
      return (
        <svg viewBox="0 0 160 140" aria-hidden="true">
          {defs}
          <Slice cx={104} cy={44} r={26} rind="#FF6A2B" flesh="tangerine" id={g("tan")} />
          {glassCard(28, 46, 96, 78, 18)}
          <path d="M52 46c0-13 10-22 24-22s24 9 24 22" fill="none" stroke="#FFF3E6" strokeOpacity="0.55" strokeWidth="5" strokeLinecap="round" />
          <rect x="46" y="74" width="44" height="7" rx="3.5" fill="#FFF3E6" opacity="0.5" />
          <rect x="46" y="88" width="28" height="7" rx="3.5" fill="#FFF3E6" opacity="0.28" />
          <circle cx="132" cy="110" r="7" fill={`url(#${g("lim")})`} />
          <circle cx="22" cy="34" r="4" fill={`url(#${g("gra")})`} />
        </svg>
      );
    case "search":
      return (
        <svg viewBox="0 0 160 140" aria-hidden="true">
          {defs}
          <rect x="98" y="88" width="16" height="42" rx="8" transform="rotate(-42 106 109)" fill="#FFF3E6" opacity="0.5" />
          <circle cx="72" cy="62" r="40" fill={`url(#${g("glass")})`} />
          <Slice cx={72} cy={62} r={30} rind="#FF3F6C" flesh="grapefruit" id={g("gra")} />
          <circle cx="72" cy="62" r="40" fill="none" stroke={`url(#${g("rim")})`} strokeWidth="5" />
          <circle cx="134" cy="30" r="6" fill={`url(#${g("sun")})`} />
          <circle cx="24" cy="112" r="5" fill={`url(#${g("lim")})`} />
        </svg>
      );
    case "seller":
      return (
        <svg viewBox="0 0 160 140" aria-hidden="true">
          {defs}
          {glassCard(30, 58, 100, 70, 14)}
          <path d="M26 40h108l-8 24H34z" fill={`url(#${g("tan")})`} />
          {[0, 1, 2, 3, 4].map((i) => (
            <path key={i} d={`M${34 + i * 20} 64c0 7 5 11 10 11s10-4 10-11`} fill={i % 2 ? "#FFF3E6" : "#FF6A2B"} opacity={i % 2 ? 0.85 : 1} />
          ))}
          <rect x="66" y="92" width="28" height="36" rx="6" fill="#FFF3E6" opacity="0.35" />
          <Slice cx={122} cy={30} r={16} rind="#A8D61E" flesh="lime" id={g("lim")} />
        </svg>
      );
    case "lock":
      return (
        <svg viewBox="0 0 160 140" aria-hidden="true">
          {defs}
          <path d="M56 62V48a24 24 0 0 1 48 0v14" fill="none" stroke="#FFF3E6" strokeOpacity="0.55" strokeWidth="9" strokeLinecap="round" />
          <rect x="40" y="58" width="80" height="66" rx="18" fill={`url(#${g("gra")})`} />
          <rect x="40.75" y="58.75" width="78.5" height="64.5" rx="17.25" fill="none" stroke="#fff" strokeOpacity="0.35" strokeWidth="1.5" />
          <ellipse cx="62" cy="68" rx="14" ry="4" fill="#fff" opacity="0.3" />
          <circle cx="80" cy="88" r="8" fill="#140E12" opacity="0.55" />
          <rect x="77" y="90" width="6" height="16" rx="3" fill="#140E12" opacity="0.55" />
          <circle cx="132" cy="44" r="6" fill={`url(#${g("sun")})`} />
        </svg>
      );
    case "key":
      return (
        <svg viewBox="0 0 160 140" aria-hidden="true">
          {defs}
          <Slice cx={60} cy={64} r={30} rind="#FFC83D" flesh="sun" id={g("sun")} />
          <path d="M88 64h48v12h-8v10h-10V76H88z" fill="#FFF3E6" opacity="0.6" />
          <circle cx="130" cy="30" r="5" fill={`url(#${g("gra")})`} />
          <path d="M28 108l4-8 4 8-8-4h8z" fill="#C4F03A" opacity="0.9" />
        </svg>
      );
    case "error":
      return (
        <svg viewBox="0 0 160 140" aria-hidden="true">
          {defs}
          {glassCard(34, 26, 92, 92, 26)}
          <path d="M80 48v30" stroke="#FF3F6C" strokeWidth="10" strokeLinecap="round" />
          <circle cx="80" cy="96" r="6" fill="#FF3F6C" />
          <circle cx="132" cy="112" r="7" fill={`url(#${g("tan")})`} />
        </svg>
      );
    case "soon":
    default:
      return (
        <svg viewBox="0 0 160 140" aria-hidden="true">
          {defs}
          <ellipse cx="80" cy="70" rx="62" ry="22" fill="none" stroke="#FFF3E6" strokeOpacity="0.18" strokeWidth="2" strokeDasharray="3 7" transform="rotate(-14 80 70)" />
          <Slice cx={80} cy={68} r={30} rind="#FF6A2B" flesh="tangerine" id={g("tan")} />
          <Slice cx={130} cy={44} r={13} rind="#A8D61E" flesh="lime" id={g("lim")} />
          <Slice cx={30} cy={98} r={15} rind="#FF3F6C" flesh="grapefruit" id={g("gra")} />
        </svg>
      );
  }
}

export function EmptyState({ art = "soon", title, text, action, compact = false }: EmptyStateProps) {
  const reduce = useReducedMotion();
  return (
    <motion.div className={`empty ${compact ? "empty--compact" : ""}`} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={springs.gentle}>
      <motion.div
        className="empty__art"
        animate={reduce ? undefined : { y: [0, -6, 0], rotate: [0, -1.5, 0] }}
        transition={reduce ? undefined : { duration: 5, repeat: Infinity, ease: "easeInOut" }}
      >
        <Art art={art} />
      </motion.div>
      <h3 className="empty__title t-h3">{title}</h3>
      {text && <p className="empty__text">{text}</p>}
      {action && <div className="empty__action">{action}</div>}
    </motion.div>
  );
}
