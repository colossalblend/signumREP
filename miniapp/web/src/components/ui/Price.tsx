// Сумма в валюте площадки: RUB → «149 ₽», XTR → свой SVG-знак звезды + число.
// Валюта по умолчанию берётся из <CurrencyProvider> (оболочка ставит Me.currency).
//
// <Price amount={149} />  <Price amount={1280} size="xl" />  <Price amount={99} currency="XTR" prefix="от" />

import { createContext, useContext, type ReactNode } from "react";
import type { Currency } from "../../api/types";
import { formatNumber, formatMoney } from "../../lib/format";
import { StarGlyph } from "./Stars";
import "./badges.css";

export type PriceSize = "xs" | "sm" | "md" | "lg" | "xl";

const CurrencyContext = createContext<Currency>("RUB");

export function CurrencyProvider({ currency, children }: { currency: Currency; children: ReactNode }) {
  return <CurrencyContext.Provider value={currency}>{children}</CurrencyContext.Provider>;
}

/** Валюта площадки из Me (через CurrencyProvider). */
export function useCurrency(): Currency {
  return useContext(CurrencyContext);
}

const GLYPH: Record<PriceSize, number> = { xs: 11, sm: 13, md: 16, lg: 20, xl: 28 };

export interface PriceProps {
  amount: number;
  /** По умолчанию — из CurrencyProvider. */
  currency?: Currency;
  size?: PriceSize;
  /** Подпись перед суммой: «от». */
  prefix?: string;
  /** Знак ★ одноцветный (currentColor) — для заливок. */
  mono?: boolean;
  className?: string;
}

export function Price({ amount, currency, size = "md", prefix, mono, className = "" }: PriceProps) {
  const ctx = useCurrency();
  const cur = currency ?? ctx;
  const label = `${prefix ? prefix + " " : ""}${formatMoney(amount, cur)}`;
  return (
    <span className={`price price--${size} ${cur === "XTR" ? "price--xtr" : "price--rub"} ${className}`} aria-label={label}>
      {prefix && <span className="price__prefix" aria-hidden="true">{prefix}</span>}
      {cur === "XTR" && <StarGlyph size={GLYPH[size]} mono={mono} />}
      <span className="price__amount t-num" aria-hidden="true">{formatNumber(amount)}</span>
      {cur === "RUB" && <span className="price__rub" aria-hidden="true">₽</span>}
    </span>
  );
}
