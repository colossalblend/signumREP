// Карточка метрики: подпись, анимированное число (или Stars), опционально дельта и спарклайн.
//
// <StatCard label="Баланс" value={dash.balance_stars} format="stars" icon={<Wallet />} tone="tangerine" spark={dash.sales_7d} />

import type { ReactNode } from "react";
import { Glass } from "./Glass";
import { AnimatedNumber } from "./AnimatedNumber";
import { Sparkline, type SparkTone } from "./Sparkline";
import { StarGlyph } from "./Stars";
import "./cards.css";

export interface StatCardProps {
  label: string;
  value: number;
  /** "stars" — со знаком ★. */
  format?: "number" | "stars";
  icon?: ReactNode;
  tone?: SparkTone;
  /** Мелкая подпись под числом («+3 за сегодня»). */
  caption?: ReactNode;
  spark?: number[];
  /** Широкая карточка на 2 колонки сетки. */
  wide?: boolean;
  onClick?: () => void;
}

export function StatCard({ label, value, format = "number", icon, tone = "tangerine", caption, spark, wide = false, onClick }: StatCardProps) {
  return (
    <Glass
      as={onClick ? "button" : "div"}
      type={onClick ? "button" : undefined}
      onClick={onClick}
      interactive={!!onClick}
      refract={false}
      radius="xl"
      className={`stat-card stat-card--${tone} ${wide ? "stat-card--wide" : ""}`}
    >
      <span className="stat-card__head">
        {icon && <span className="stat-card__icon">{icon}</span>}
        <span className="stat-card__label">{label}</span>
      </span>
      <span className="stat-card__value">
        {format === "stars" && <StarGlyph size={wide ? 26 : 20} />}
        <AnimatedNumber value={value} />
      </span>
      {(caption || spark) && (
        <span className="stat-card__foot">
          {caption && <span className="stat-card__caption">{caption}</span>}
          {spark && spark.length > 1 && <Sparkline data={spark} tone={tone} width={wide ? 150 : 84} height={wide ? 46 : 34} />}
        </span>
      )}
    </Glass>
  );
}
