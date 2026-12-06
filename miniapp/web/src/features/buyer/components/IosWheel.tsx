// Колесо выбора версии iOS: прокрутка с привязкой к строкам, стеклянная полоса по центру,
// строки по краям уходят в перспективу. Клавиатура: стрелки вверх/вниз.

import { useCallback, useEffect, useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { useReducedMotion } from "motion/react";
import { haptic } from "../../../lib/telegram";

const ROW = 44;
const VISIBLE = 5;

export interface IosWheelProps {
  values: string[];
  value: string;
  onChange: (v: string) => void;
  /** Версии, которые не подходят (рисуются приглушённо). */
  isDimmed?: (v: string) => boolean;
  label: string;
}

export function IosWheel({ values, value, onChange, isDimmed, label }: IosWheelProps) {
  const ref = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const lastIndex = useRef(Math.max(0, values.indexOf(value)));
  const settle = useRef<number | undefined>(undefined);
  const frame = useRef<number | undefined>(undefined);
  const changeRef = useRef(onChange);
  changeRef.current = onChange;

  const paint = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const center = el.scrollTop / ROW;
    const items = el.querySelectorAll<HTMLElement>(".ios-wheel__item");
    items.forEach((item, i) => {
      const d = Math.max(-2.6, Math.min(2.6, i - center));
      const a = Math.abs(d);
      item.style.transform = reduce ? "" : `perspective(420px) rotateX(${-d * 17}deg) scale(${1 - a * 0.07})`;
      item.style.opacity = String(Math.max(0.18, 1 - a * 0.32));
    });
  }, [reduce]);

  // Начальная позиция — выбранная версия.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const i = Math.max(0, values.indexOf(value));
    el.scrollTop = i * ROW;
    lastIndex.current = i;
    paint();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values]);

  // Внешняя смена значения (например, сброс) — докрутить.
  useEffect(() => {
    const el = ref.current;
    const i = values.indexOf(value);
    if (!el || i < 0 || i === Math.round(el.scrollTop / ROW)) return;
    el.scrollTo({ top: i * ROW, behavior: reduce ? "auto" : "smooth" });
  }, [value, values, reduce]);

  useEffect(() => () => {
    window.clearTimeout(settle.current);
    if (frame.current) cancelAnimationFrame(frame.current);
  }, []);

  const onScroll = () => {
    const el = ref.current;
    if (!el) return;
    if (frame.current) cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(paint);
    const i = Math.max(0, Math.min(values.length - 1, Math.round(el.scrollTop / ROW)));
    if (i !== lastIndex.current) {
      lastIndex.current = i;
      haptic.select();
    }
    window.clearTimeout(settle.current);
    settle.current = window.setTimeout(() => {
      const v = values[lastIndex.current];
      if (v && v !== value) changeRef.current(v);
    }, 110);
  };

  const go = (i: number) => {
    const el = ref.current;
    if (!el) return;
    const n = Math.max(0, Math.min(values.length - 1, i));
    el.scrollTo({ top: n * ROW, behavior: reduce ? "auto" : "smooth" });
  };

  const onKey = (e: KeyboardEvent) => {
    const i = values.indexOf(value);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      go(i + 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      go(i - 1);
    }
  };

  const active = values.indexOf(value);
  return (
    <div className="ios-wheel" style={{ height: ROW * VISIBLE }}>
      <div className="ios-wheel__band glass glass--soft" aria-hidden="true" />
      <div
        ref={ref}
        className="ios-wheel__scroller"
        role="listbox"
        aria-label={label}
        aria-activedescendant={active >= 0 ? `ios-opt-${active}` : undefined}
        tabIndex={0}
        onScroll={onScroll}
        onKeyDown={onKey}
        style={{ paddingBlock: ROW * Math.floor(VISIBLE / 2) }}
      >
        {values.map((v, i) => (
          <div
            key={v}
            id={`ios-opt-${i}`}
            role="option"
            aria-selected={v === value}
            className={`ios-wheel__item ${v === value ? "is-selected" : ""} ${isDimmed?.(v) ? "is-dimmed" : ""}`}
            style={{ height: ROW }}
            onClick={() => go(i)}
          >
            <span className="ios-wheel__prefix">iOS</span> {v}
          </div>
        ))}
      </div>
    </div>
  );
}
