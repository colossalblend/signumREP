// Переключатель «Продаю» / «Скрыто»: капсула с пружинным бегунком.

import { m as motion } from "motion/react";
import { haptic } from "../../../lib/telegram";
import { springs } from "../../../lib/motion";
import "./seller.css";

export function Toggle({ checked, onChange, label, disabled = false, busy = false }: { checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean; busy?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`sp-toggle ${checked ? "is-on" : ""} ${busy ? "is-busy" : ""}`}
      onClick={() => {
        haptic.select();
        onChange(!checked);
      }}
    >
      <motion.span className="sp-toggle__knob" layout transition={springs.liquid} whileTap={{ scaleX: 1.18 }} />
    </button>
  );
}
