// Ввод 6-значного кода: одно настоящее поле поверх шести ячеек.
// Так работают вставка, автоподстановка из SMS (autocomplete="one-time-code")
// и цифровая клавиатура. onComplete вызывается, когда набраны все 6 цифр.

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { m as motion } from "motion/react";
import { haptic } from "../../../lib/telegram";
import { springs } from "../../../lib/motion";
import "./seller.css";

export interface OtpInputHandle {
  focus: () => void;
}

interface Props {
  value: string;
  onChange: (v: string) => void;
  onComplete?: (v: string) => void;
  autoFocus?: boolean;
  disabled?: boolean;
  error?: boolean;
  label?: string;
  size?: "md" | "sm";
  /** Успех: ячейки подсвечиваются лаймом. */
  success?: boolean;
}

export const OtpInput = forwardRef<OtpInputHandle, Props>(function OtpInput({ value, onChange, onComplete, autoFocus, disabled, error, label = "Код подтверждения", size = "md", success }, ref) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const [shake, setShake] = useState(0);

  useImperativeHandle(ref, () => ({ focus: () => inputRef.current?.focus({ preventScroll: true }) }), []);

  useEffect(() => {
    if (!autoFocus) return;
    const t = window.setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 280);
    return () => window.clearTimeout(t);
  }, [autoFocus]);

  useEffect(() => {
    if (error) setShake((n) => n + 1);
  }, [error]);

  const set = (raw: string) => {
    const digits = raw.replace(/\D/g, "").slice(0, 6);
    if (digits === value) return;
    if (digits.length > value.length) haptic.select();
    onChange(digits);
    if (digits.length === 6) onComplete?.(digits);
  };

  const cells = Array.from({ length: 6 }, (_, i) => value[i] ?? "");
  const active = Math.min(value.length, 5);

  return (
    <motion.div
      key={shake}
      className={`sp-otp sp-otp--${size} ${error ? "is-error" : ""} ${success ? "is-success" : ""} ${disabled ? "is-disabled" : ""}`}
      animate={shake ? { x: [0, -9, 8, -6, 4, 0] } : undefined}
      transition={{ duration: 0.38 }}
      onClick={() => inputRef.current?.focus()}
    >
      <input
        ref={inputRef}
        className="sp-otp__input"
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        maxLength={6}
        aria-label={label}
        disabled={disabled}
        value={value}
        onChange={(e) => set(e.target.value)}
        onPaste={(e) => {
          e.preventDefault();
          set(e.clipboardData.getData("text"));
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
      />
      {cells.map((d, i) => (
        <span key={i} className={`sp-otp__cell ${d ? "is-filled" : ""} ${focused && i === active && !disabled ? "is-active" : ""} ${i === 2 ? "is-gap" : ""}`} aria-hidden="true">
          {d ? (
            <motion.span key={d + i} initial={{ y: 10, opacity: 0, scale: 0.7 }} animate={{ y: 0, opacity: 1, scale: 1 }} transition={springs.bouncy}>
              {d}
            </motion.span>
          ) : focused && i === active && !disabled ? (
            <span className="sp-otp__caret" />
          ) : null}
        </span>
      ))}
    </motion.div>
  );
});
