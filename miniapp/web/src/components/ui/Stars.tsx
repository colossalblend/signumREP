// Сумма в Telegram Stars с собственным SVG-знаком (не эмодзи).
//
// <Stars amount={149} />  <Stars amount={1280} size="xl" />  <StarGlyph size={14} />

import { useId } from "react";
import { formatStars } from "../../lib/format";
import "./badges.css";

export type StarsSize = "xs" | "sm" | "md" | "lg" | "xl";

/** Пятиконечная звезда со скруглёнными лучами и сочным градиентом sun → tangerine. */
export function StarGlyph({ size = 16, className = "", mono = false }: { size?: number; className?: string; mono?: boolean }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg className={`star-glyph ${className}`} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {!mono && (
        <defs>
          <linearGradient id={`sg-${id}`} x1="0.2" y1="0" x2="0.8" y2="1">
            <stop offset="0" stopColor="#FFE07A" />
            <stop offset="0.5" stopColor="#FFC83D" />
            <stop offset="1" stopColor="#FF8A3D" />
          </linearGradient>
        </defs>
      )}
      <path
        d="M12 2.6c.5 0 .95.28 1.17.73l2.25 4.56 5.03.73c.49.07.9.42 1.05.89.15.47.03.99-.33 1.33l-3.64 3.55.86 5.01c.08.49-.12.98-.52 1.27-.4.29-.93.33-1.37.1L12 18.4l-4.5 2.37c-.44.23-.97.19-1.37-.1-.4-.29-.6-.78-.52-1.27l.86-5.01-3.64-3.55a1.3 1.3 0 0 1 .72-2.22l5.03-.73 2.25-4.56c.22-.45.67-.73 1.17-.73Z"
        fill={mono ? "currentColor" : `url(#sg-${id})`}
      />
      {!mono && <path d="M9.2 8.6 12 4.4l1.2 2.4" fill="none" stroke="#FFF6D8" strokeOpacity="0.75" strokeWidth="1.2" strokeLinecap="round" />}
    </svg>
  );
}

const GLYPH: Record<StarsSize, number> = { xs: 11, sm: 13, md: 16, lg: 20, xl: 28 };

export interface StarsProps {
  amount: number;
  size?: StarsSize;
  /** Подпись перед суммой: «от». */
  prefix?: string;
  /** Знак ★ одноцветный (currentColor) — для заливок. */
  mono?: boolean;
  className?: string;
}

export function Stars({ amount, size = "md", prefix, mono, className = "" }: StarsProps) {
  return (
    <span className={`stars stars--${size} ${className}`} aria-label={`${prefix ? prefix + " " : ""}${amount} Stars`}>
      {prefix && <span className="stars__prefix">{prefix}</span>}
      <StarGlyph size={GLYPH[size]} mono={mono} />
      <span className="stars__amount t-num">{formatStars(amount)}</span>
    </span>
  );
}
