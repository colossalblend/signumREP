// Секрет (пароль Apple ID): скрыт точками, раскрывается по нажатию на «глаз» или пока
// палец удерживает поле; через 60 с прячется сам (полоска показывает остаток). Кнопка копирования.
// Значение не логируется и не попадает в DOM, пока скрыто.
//
// <SecretField label="Пароль" value={creds.password} />  <SecretField label="Apple ID" value={creds.apple_id} masked={false} />

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, m as motion } from "motion/react";
import { Check, Copy, Eye, EyeOff } from "lucide-react";
import { haptic } from "../../lib/telegram";
import { springs } from "../../lib/motion";
import { copyText } from "./OtpCode";
import { toast } from "./Toast";
import "./secure.css";

export interface SecretFieldProps {
  label: ReactNode;
  value: string;
  /** false — значение показано сразу (например, Apple ID), остаётся только копирование. */
  masked?: boolean;
  /** Автоскрытие, мс. По умолчанию 60 000 (требование контракта). */
  autoHideMs?: number;
  copyable?: boolean;
  /** Иконка слева. */
  icon?: ReactNode;
  /** Сообщение тоста после копирования. */
  copiedText?: string;
}

const DOTS = "••••••••••";

export function SecretField({ label, value, masked = true, autoHideMs = 60_000, copyable = true, icon, copiedText }: SecretFieldProps) {
  const [shown, setShown] = useState(!masked);
  const [held, setHeld] = useState(false);
  const [copied, setCopied] = useState(false);
  const [deadline, setDeadline] = useState<number | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const visible = shown || held;

  const hide = useCallback(() => {
    setShown(false);
    setDeadline(null);
    window.clearTimeout(timer.current);
  }, []);

  useEffect(() => () => window.clearTimeout(timer.current), []);
  // Уходим в фон — прячем.
  useEffect(() => {
    if (!masked) return;
    const onVis = () => document.visibilityState === "hidden" && hide();
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [masked, hide]);

  const toggle = () => {
    if (!masked) return;
    haptic.tap();
    if (shown) {
      hide();
      return;
    }
    setShown(true);
    setDeadline(Date.now() + autoHideMs);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(hide, autoHideMs);
  };

  const copy = async () => {
    if (await copyText(value, { sensitive: masked })) {
      setCopied(true);
      haptic.success();
      toast.success(copiedText ?? "Скопировано", { silent: true, description: masked ? "Через минуту уберём из буфера" : undefined });
      window.setTimeout(() => setCopied(false), 1600);
    } else {
      toast.error("Не удалось скопировать");
    }
  };

  return (
    <div className={`secret ${visible ? "is-visible" : ""}`}>
      {icon && <span className="secret__icon">{icon}</span>}
      <div
        className="secret__body"
        onPointerDown={() => masked && !shown && (setHeld(true), haptic.soft())}
        onPointerUp={() => setHeld(false)}
        onPointerLeave={() => setHeld(false)}
        onPointerCancel={() => setHeld(false)}
      >
        <span className="secret__label">{label}</span>
        <span className="secret__value">
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={visible ? "v" : "h"}
              className={visible ? "secret__text" : "secret__dots"}
              initial={{ opacity: 0, filter: "blur(6px)" }}
              animate={{ opacity: 1, filter: "blur(0px)" }}
              exit={{ opacity: 0, filter: "blur(6px)" }}
              transition={{ duration: 0.18 }}
            >
              {visible ? value : DOTS}
            </motion.span>
          </AnimatePresence>
        </span>
        {masked && deadline && shown && (
          <motion.span key={deadline} className="secret__timer" initial={{ scaleX: 1 }} animate={{ scaleX: 0 }} transition={{ duration: autoHideMs / 1000, ease: "linear" }} />
        )}
      </div>
      <div className="secret__actions">
        {masked && (
          <motion.button type="button" className="secret__btn" aria-label={shown ? "Скрыть" : "Показать на 60 секунд"} aria-pressed={shown} onClick={toggle} whileTap={{ scale: 0.88 }} transition={springs.press}>
            {shown ? <EyeOff /> : <Eye />}
          </motion.button>
        )}
        {copyable && (
          <motion.button type="button" className="secret__btn" aria-label="Копировать" onClick={copy} whileTap={{ scale: 0.88 }} transition={springs.press}>
            {copied ? <Check /> : <Copy />}
          </motion.button>
        )}
      </div>
    </div>
  );
}
