// Сегменты со скользящим стеклянным индикатором (motion layoutId).
//
// <SegmentedControl value={tab} onChange={setTab} options={[{ value: "all", label: "Все" }, …]} />

import { useId, type ReactNode } from "react";
import { LayoutGroup, m as motion } from "motion/react";
import { haptic } from "../../lib/telegram";
import { springs } from "../../lib/motion";
import "./segmented.css";

export interface SegmentOption<T extends string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  /** Счётчик справа от подписи. */
  badge?: number;
}

export interface SegmentedControlProps<T extends string> {
  options: SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  size?: "sm" | "md";
  block?: boolean;
  /** Подпись группы для скринридера. */
  label?: string;
}

export function SegmentedControl<T extends string>({ options, value, onChange, size = "md", block = true, label }: SegmentedControlProps<T>) {
  const id = useId();
  return (
    <LayoutGroup id={id}>
      <div role="tablist" aria-label={label} className={`segmented glass glass--soft segmented--${size} ${block ? "segmented--block" : ""}`} data-refract="true">
        {options.map((o) => {
          const active = o.value === value;
          return (
            <button
              key={o.value}
              type="button"
              role="tab"
              aria-selected={active}
              className={`segmented__item ${active ? "is-active" : ""}`}
              onClick={() => {
                if (active) return;
                haptic.select();
                onChange(o.value);
              }}
            >
              {active && <motion.span layoutId="seg-thumb" className="segmented__thumb" transition={springs.liquid} />}
              <span className="segmented__label">
                {o.icon}
                {o.label}
                {o.badge !== undefined && o.badge > 0 && <span className="segmented__badge t-num">{o.badge}</span>}
              </span>
            </button>
          );
        })}
      </div>
    </LayoutGroup>
  );
}
