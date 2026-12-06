import { LoaderCircle, X } from "lucide-react";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";

export type LoginKind = "credentials" | "code" | "resend";

/**
 * Что, скорее всего, происходит сейчас. Бэкенд сообщает только ожидание
 * занятого ipatool (событие login-progress), остальное — по времени: подключение и проверка пароля обычно укладываются
 * в несколько секунд, а дальше Apple чаще всего ждёт подтверждения на iPhone.
 */
function stageText(kind: LoginKind, seconds: number): string {
  if (kind === "code") {
    if (seconds < 3) return "Проверяем код…";
    if (seconds < 10) return "Завершаем вход…";
    return "Загружаем данные аккаунта…";
  }
  if (kind === "resend") {
    return seconds < 6 ? "Запрашиваем новый код…" : "Ждём, пока Apple отправит код…";
  }
  if (seconds < 3) return "Подключение к Apple…";
  if (seconds < 9) return "Проверка пароля…";
  if (seconds < 25) return "Ожидание ответа Apple — может прийти запрос кода на iPhone…";
  return "Apple отвечает дольше обычного. Проверьте интернет и уведомления на iPhone.";
}

function formatElapsed(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** Плашка ожидания входа: этап, секундомер и кнопка «Отменить». */
export default function LoginProgress({
  kind,
  startedAt,
  onCancel,
}: {
  kind: LoginKind;
  startedAt: number;
  onCancel?: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  // Вход ждёт замок, занятый другой операцией: бэкенд называет её
  // («Ждём завершения загрузки приложения…»), null — ожидание кончилось.
  const [waiting, setWaiting] = useState<string | null>(null);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  useEffect(() => {
    const unlisten = listen<{ waiting: string | null }>("login-progress", ({ payload }) => {
      setWaiting(payload?.waiting ?? null);
    });
    return () => {
      void unlisten.then((stop) => stop());
    };
  }, []);
  const seconds = Math.max(0, Math.floor((now - startedAt) / 1000));
  const slow = kind === "credentials" && seconds >= 25;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex items-center gap-3 rounded-xl border p-3 text-xs leading-5 ${
        slow ? "border-amber-400/20 bg-amber-400/[0.06] text-amber-100" : "border-brand-400/20 bg-brand-500/[0.07] text-slate-300"
      }`}
    >
      <LoaderCircle size={16} className="shrink-0 animate-spin text-brand-400" />
      <span className="min-w-0 flex-1">{waiting ?? stageText(kind, seconds)}</span>
      <span className="shrink-0 tabular-nums text-slate-500" aria-label={`Прошло ${seconds} с`}>
        {formatElapsed(seconds)}
      </span>
      {onCancel && (
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 font-semibold text-slate-400 transition hover:bg-white/[0.06] hover:text-slate-100"
        >
          <X size={13} />
          Отменить
        </button>
      )}
    </div>
  );
}
