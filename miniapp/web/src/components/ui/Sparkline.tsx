// Мини-график: плавная кривая с заливкой, рисуется при появлении (pathLength).
//
// <Sparkline data={dashboard.sales_7d} tone="tangerine" height={44} />

import { useId, useMemo } from "react";
import { m as motion, useReducedMotion } from "motion/react";

export type SparkTone = "tangerine" | "lime" | "grapefruit" | "sun" | "berry";

export interface SparklineProps {
  data: number[];
  width?: number;
  height?: number;
  tone?: SparkTone;
  /** Заливка под линией. */
  fill?: boolean;
  /** Точка на последнем значении. */
  dot?: boolean;
  className?: string;
  /** Подпись для скринридера. */
  label?: string;
}

/** Сглаженный путь (монотонная кубическая интерполяция — без «перелётов» ниже нуля). */
function smoothPath(pts: [number, number][]): string {
  if (pts.length < 2) return pts.length ? `M${pts[0][0]},${pts[0][1]}` : "";
  const n = pts.length;
  const dx: number[] = [];
  const m: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(pts[i + 1][0] - pts[i][0]);
    m.push((pts[i + 1][1] - pts[i][1]) / dx[i]);
  }
  const t: number[] = [m[0]];
  for (let i = 1; i < n - 1; i++) t.push(m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2);
  t.push(m[n - 2]);
  let d = `M${pts[0][0].toFixed(2)},${pts[0][1].toFixed(2)}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    const h = dx[i] / 3;
    d += ` C${(x0 + h).toFixed(2)},${(y0 + t[i] * h).toFixed(2)} ${(x1 - h).toFixed(2)},${(y1 - t[i + 1] * h).toFixed(2)} ${x1.toFixed(2)},${y1.toFixed(2)}`;
  }
  return d;
}

export function Sparkline({ data, width = 120, height = 40, tone = "tangerine", fill = true, dot = true, className = "", label }: SparklineProps) {
  const id = useId().replace(/:/g, "");
  const reduce = useReducedMotion();
  const { line, area, last } = useMemo(() => {
    const pad = 3;
    const max = Math.max(1, ...data);
    const min = Math.min(0, ...data);
    const span = max - min || 1;
    const step = data.length > 1 ? (width - pad * 2) / (data.length - 1) : 0;
    const pts = data.map((v, i) => [pad + i * step, pad + (height - pad * 2) * (1 - (v - min) / span)] as [number, number]);
    const line = smoothPath(pts);
    const area = pts.length ? `${line} L${pts[pts.length - 1][0]},${height} L${pts[0][0]},${height} Z` : "";
    return { line, area, last: pts[pts.length - 1] };
  }, [data, width, height]);

  const color = `var(--${tone === "berry" ? "berry" : tone})`;
  return (
    <svg className={`sparkline ${className}`} width={width} height={height} viewBox={`0 0 ${width} ${height}`} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} style={{ overflow: "visible" }}>
      <defs>
        <linearGradient id={`sp-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.38" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {fill && area && (
        <motion.path d={area} fill={`url(#sp-${id})`} initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.6, delay: 0.35 }} />
      )}
      {line && (
        <motion.path
          d={line}
          fill="none"
          stroke={color}
          strokeWidth={2.25}
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={reduce ? false : { pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 1, ease: [0.16, 1, 0.3, 1] }}
        />
      )}
      {dot && last && (
        <motion.circle
          cx={last[0]}
          cy={last[1]}
          r={3.5}
          fill={color}
          stroke="var(--bg)"
          strokeWidth={2}
          initial={reduce ? false : { scale: 0 }}
          animate={{ scale: 1 }}
          transition={{ type: "spring", stiffness: 500, damping: 18, delay: 0.9 }}
        />
      )}
    </svg>
  );
}
