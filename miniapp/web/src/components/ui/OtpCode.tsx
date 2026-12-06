// Код 2FA: 6 крупных цифр. Ожидание — «дышащие» ячейки; когда код пришёл — цифры
// переворачиваются по очереди. Кнопка копирования + таймер жизни кода.
//
// <OtpCode code={req?.code ?? null} waiting={req?.status === "waiting"} expiresAt={req?.expires_at} />

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, m as motion, useReducedMotion } from "motion/react";
import { Check, Copy } from "lucide-react";
import { haptic } from "../../lib/telegram";
import { formatCountdown } from "../../lib/format";
import { useNow } from "../../lib/useAsync";
import { springs } from "../../lib/motion";
import { toast } from "./Toast";
import "./secure.css";

export interface OtpCodeProps {
  /** 6 цифр или null, пока кода нет. */
  code: string | null;
  /** Идёт ожидание ответа продавца. */
  waiting?: boolean;
  /** ISO — когда код перестанет быть виден. */
  expiresAt?: string;
  /** Колбэк после копирования. */
  onCopy?: () => void;
}

let clearTimer: number | undefined;

/** Через минуту стираем скопированный пароль или код из буфера (новое копирование перезапускает таймер). */
function scheduleClipboardClear(text: string, afterMs = 60_000) {
  window.clearTimeout(clearTimer);
  clearTimer = window.setTimeout(async () => {
    // Буфер не читаем: на iOS это вызывает системный запрос «Вставить».
    void text;
    try {
      await navigator.clipboard.writeText("");
    } catch {
      /* без доступа к буферу ничего не сделать */
    }
  }, afterMs);
}

export async function copyText(text: string, opts: { sensitive?: boolean } = {}): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    if (opts.sensitive) scheduleClipboardClear(text);
    return true;
  } catch {
    // Запасной путь для старых WebView.
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

export function OtpCode({ code, waiting = false, expiresAt, onCopy }: OtpCodeProps) {
  const reduce = useReducedMotion();
  const now = useNow(1000);
  const [copied, setCopied] = useState(false);
  const prevCode = useRef<string | null>(null);
  const digits = (code ?? "").padEnd(6, " ").slice(0, 6).split("");
  const left = expiresAt ? new Date(expiresAt).getTime() - now : null;
  const expired = left !== null && left <= 0;

  useEffect(() => {
    if (code && code !== prevCode.current) haptic.success();
    prevCode.current = code;
  }, [code]);

  const copy = async () => {
    if (!code) return;
    if (await copyText(code, { sensitive: true })) {
      setCopied(true);
      haptic.success();
      toast.success("Код скопирован", { silent: true, description: "Вставьте его в окне входа Apple ID" });
      onCopy?.();
      window.setTimeout(() => setCopied(false), 1800);
    } else {
      toast.error("Не удалось скопировать — введите код вручную");
    }
  };

  return (
    <div className={`otp ${code && !expired ? "has-code" : ""} ${waiting ? "is-waiting" : ""} ${expired ? "is-expired" : ""}`}>
      <div className="otp__cells" role="group" aria-label={code ? `Код ${code.split("").join(" ")}` : waiting ? "Ждём код от продавца" : "Кода пока нет"}>
        {digits.map((d, i) => (
          <span key={i} className={`otp__cell ${i === 2 ? "otp__cell--gap" : ""}`}>
            <AnimatePresence mode="popLayout" initial={false}>
              {code && d !== " " ? (
                <motion.span
                  key={`${code}-${i}`}
                  className="otp__digit t-num"
                  initial={reduce ? { opacity: 0 } : { rotateX: -90, y: -10, opacity: 0 }}
                  animate={{ rotateX: 0, y: 0, opacity: 1 }}
                  exit={{ opacity: 0, y: 8 }}
                  transition={{ ...springs.bouncy, delay: reduce ? 0 : i * 0.07 }}
                >
                  {d}
                </motion.span>
              ) : (
                <motion.span key="dot" className="otp__dot" style={{ animationDelay: `${i * 0.12}s` }} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
              )}
            </AnimatePresence>
          </span>
        ))}
      </div>
      <div className="otp__meta">
        <span className="otp__timer t-num">
          {code && left !== null && !expired && <>Действует ещё {formatCountdown(left)}</>}
          {code && expired && "Код истёк — запросите новый"}
          {!code && waiting && "Продавец получил запрос…"}
          {!code && !waiting && "Код появится здесь"}
        </span>
        {code && !expired && (
          <motion.button type="button" className="otp__copy" onClick={copy} whileTap={{ scale: 0.92 }} transition={springs.press}>
            {copied ? <Check /> : <Copy />}
            {copied ? "Скопирован" : "Копировать"}
          </motion.button>
        )}
      </div>
    </div>
  );
}
