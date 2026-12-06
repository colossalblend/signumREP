// Поля ввода с подписью, подсказкой и ошибкой. Подпись всегда видима (не placeholder).
//
// <Field label="Apple ID" type="email" value={v} onChange={(e) => setV(e.target.value)} error={err} hint="Почта аккаунта" />
// <TextArea label="Опишите проблему" maxLength={500} value={t} onChange={…} />
// <NumberField label="Цена" value={price} onChange={setPrice} min={1} max={100000} step={5} suffix={<StarGlyph />} />

import { forwardRef, useId, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from "react";
import { Minus, Plus } from "lucide-react";
import { m as motion, AnimatePresence } from "motion/react";
import { haptic } from "../../lib/telegram";
import { springs } from "../../lib/motion";
import "./field.css";

interface FieldChrome {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  /** Иконка слева внутри поля. */
  leading?: ReactNode;
  /** Элемент справа внутри поля (кнопка, единицы). */
  trailing?: ReactNode;
}

function FieldShell({ id, label, hint, error, children, counter }: { id: string; label: ReactNode; hint?: ReactNode; error?: ReactNode; children: ReactNode; counter?: ReactNode }) {
  return (
    <div className={`field ${error ? "has-error" : ""}`}>
      <div className="field__top">
        <label className="field__label" htmlFor={id}>
          {label}
        </label>
        {counter}
      </div>
      {children}
      <AnimatePresence initial={false} mode="wait">
        {error ? (
          <motion.p key="err" id={`${id}-msg`} className="field__msg field__msg--error" role="alert" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={springs.snappy}>
            {error}
          </motion.p>
        ) : hint ? (
          <motion.p key="hint" id={`${id}-msg`} className="field__msg" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            {hint}
          </motion.p>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

export interface FieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "size">, FieldChrome {}

export const Field = forwardRef<HTMLInputElement, FieldProps>(function Field({ label, hint, error, leading, trailing, id, className = "", ...rest }, ref) {
  const auto = useId();
  const fid = id ?? auto;
  return (
    <FieldShell id={fid} label={label} hint={hint} error={error}>
      <div className={`field__control ${className}`}>
        {leading && <span className="field__leading">{leading}</span>}
        <input ref={ref} id={fid} className="field__input" aria-invalid={!!error || undefined} aria-describedby={error || hint ? `${fid}-msg` : undefined} {...rest} />
        {trailing && <span className="field__trailing">{trailing}</span>}
      </div>
    </FieldShell>
  );
});

export interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement>, Omit<FieldChrome, "leading" | "trailing"> {
  /** Показывать счётчик «12/500» (нужен maxLength). */
  showCount?: boolean;
}

export const TextArea = forwardRef<HTMLTextAreaElement, TextAreaProps>(function TextArea({ label, hint, error, id, rows = 4, showCount = true, maxLength, value, className = "", ...rest }, ref) {
  const auto = useId();
  const fid = id ?? auto;
  const len = typeof value === "string" ? value.length : 0;
  return (
    <FieldShell
      id={fid}
      label={label}
      hint={hint}
      error={error}
      counter={showCount && maxLength ? <span className={`field__counter t-num ${len > maxLength * 0.9 ? "is-near" : ""}`}>{len}/{maxLength}</span> : undefined}
    >
      <div className={`field__control field__control--area ${className}`}>
        <textarea ref={ref} id={fid} rows={rows} maxLength={maxLength} value={value} className="field__input" aria-invalid={!!error || undefined} aria-describedby={error || hint ? `${fid}-msg` : undefined} {...rest} />
      </div>
    </FieldShell>
  );
});

export interface NumberFieldProps extends Omit<FieldChrome, "leading"> {
  value: number | null;
  onChange: (value: number | null) => void;
  min?: number;
  max?: number;
  step?: number;
  /** Единицы справа от числа (например, <StarGlyph />). */
  suffix?: ReactNode;
  id?: string;
  disabled?: boolean;
  placeholder?: string;
}

export function NumberField({ label, hint, error, value, onChange, min = 0, max = Number.MAX_SAFE_INTEGER, step = 1, suffix, id, disabled, placeholder }: NumberFieldProps) {
  const auto = useId();
  const fid = id ?? auto;
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  const bump = (dir: 1 | -1) => {
    haptic.select();
    onChange(clamp((value ?? min) + dir * step));
  };
  return (
    <FieldShell id={fid} label={label} hint={hint} error={error}>
      <div className="field__control field__control--number">
        <motion.button type="button" className="field__step" aria-label="Меньше" disabled={disabled || (value ?? min) <= min} onClick={() => bump(-1)} whileTap={{ scale: 0.88 }} transition={springs.press}>
          <Minus />
        </motion.button>
        <div className="field__number">
          <input
            id={fid}
            className="field__input t-num"
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete="off"
            disabled={disabled}
            placeholder={placeholder}
            value={value ?? ""}
            style={{ width: `${Math.max(2, String(value ?? placeholder ?? "").length) + 1}ch` }}
            aria-invalid={!!error || undefined}
            aria-describedby={error || hint ? `${fid}-msg` : undefined}
            onChange={(e) => {
              const digits = e.target.value.replace(/\D/g, "").slice(0, 9);
              onChange(digits === "" ? null : Number(digits));
            }}
            onBlur={() => value !== null && onChange(clamp(value))}
          />
          {suffix && <span className="field__suffix">{suffix}</span>}
        </div>
        <motion.button type="button" className="field__step" aria-label="Больше" disabled={disabled || (value ?? min) >= max} onClick={() => bump(1)} whileTap={{ scale: 0.88 }} transition={springs.press}>
          <Plus />
        </motion.button>
      </div>
    </FieldShell>
  );
}
