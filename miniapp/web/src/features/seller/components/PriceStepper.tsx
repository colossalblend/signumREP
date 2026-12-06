// Компактная цена в строке: «−  159 ₽  +». Только цифры, пределы min..max.

import { Minus, Plus } from "lucide-react";
import { m as motion } from "motion/react";
import { StarGlyph } from "../../../components/ui";
import type { Currency } from "../../../api";
import { haptic } from "../../../lib/telegram";
import { springs } from "../../../lib/motion";
import "./seller.css";

export function PriceStepper({ value, onChange, min = 1, max = 100_000, step = 10, currency, invalid, label }: { value: number | null; onChange: (v: number | null) => void; min?: number; max?: number; step?: number; currency: Currency; invalid?: boolean; label: string }) {
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  const bump = (dir: 1 | -1) => {
    haptic.select();
    const base = value ?? min;
    // Шаг «к круглому»: 159 → 160 → 170.
    const next = dir === 1 ? Math.floor(base / step) * step + step : Math.ceil(base / step) * step - step;
    onChange(clamp(next));
  };
  return (
    <div className={`sp-stepper ${invalid ? "is-invalid" : ""}`}>
      <motion.button type="button" aria-label="Дешевле" disabled={(value ?? min) <= min} whileTap={{ scale: 0.86 }} transition={springs.press} onClick={() => bump(-1)}>
        <Minus />
      </motion.button>
      <label className="sp-stepper__value">
        <input
          className="t-num"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="off"
          aria-label={label}
          aria-invalid={invalid || undefined}
          value={value ?? ""}
          placeholder="0"
          style={{ width: `${Math.max(2, String(value ?? "").length) + 0.6}ch` }}
          onChange={(e) => {
            const digits = e.target.value.replace(/\D/g, "").slice(0, 6);
            onChange(digits === "" ? null : Number(digits));
          }}
        />
        <span className="sp-stepper__cur">{currency === "XTR" ? <StarGlyph size={15} /> : "₽"}</span>
      </label>
      <motion.button type="button" aria-label="Дороже" disabled={(value ?? min) >= max} whileTap={{ scale: 0.86 }} transition={springs.press} onClick={() => bump(1)}>
        <Plus />
      </motion.button>
    </div>
  );
}
