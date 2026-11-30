// Запросы кода (/seller/2fa): покупатель просит код подтверждения Apple —
// продавец вводит 6 цифр со своего устройства. Опрос каждые 4 с.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, Clock, Send } from "lucide-react";
import { api, errorMessage, type TwoFaRequest } from "../../api";
import { EmptyState, Glass, GlassButton, PageHeader, Skeleton, toast } from "../../components/ui";
import { useAsync, useInterval, useNow } from "../../lib/useAsync";
import { formatCountdown, formatRelative } from "../../lib/format";
import { springs } from "../../lib/motion";
import { haptic } from "../../lib/telegram";
import { OtpInput } from "./components/OtpInput";
import { ErrorBlock } from "./components/ErrorBlock";
import "./components/seller.css";

export default function SellerTwoFaPage() {
  const { data, error, reload } = useAsync((signal) => api.seller.twoFa({ signal }), []);
  useInterval(() => void reload(true), 4000);
  const now = useNow(1000);
  // Ответили — держим карточку ещё ~1,8 с ради анимации успеха.
  const [answered, setAnswered] = useState<Record<string, TwoFaRequest>>({});
  const known = useRef(new Set<string>());

  // Новый запрос — лёгкий отклик.
  useEffect(() => {
    if (!data) return;
    let fresh = false;
    for (const r of data.items) {
      if (!known.current.has(r.id)) {
        if (known.current.size > 0) fresh = true;
        known.current.add(r.id);
      }
    }
    if (fresh) haptic.warning();
  }, [data]);

  const onAnswered = useCallback((r: TwoFaRequest) => {
    setAnswered((m) => ({ ...m, [r.id]: r }));
    window.setTimeout(() => {
      setAnswered((m) => {
        const next = { ...m };
        delete next[r.id];
        return next;
      });
      void reload(true);
    }, 1900);
  }, [reload]);

  const list = useMemo(() => {
    const items = (data?.items ?? []).filter((r) => answered[r.id] || new Date(r.expires_at).getTime() > now);
    for (const r of Object.values(answered)) if (!items.some((x) => x.id === r.id)) items.push(r);
    return items.sort((a, b) => a.created_at.localeCompare(b.created_at));
  }, [data, answered, now]);

  const waiting = list.filter((r) => !answered[r.id]).length;

  return (
    <div className="page">
      <PageHeader eyebrow="Продажи" title="Коды" subtitle={data ? (waiting ? `Ждут ответа: ${waiting}` : "Новые запросы появятся сами") : " "} />
      <Glass className="sp-howto" radius="lg" refract={false}>
        <Clock />
        <span>Покупатель входит в ваш Apple ID, и Apple присылает код на ваше устройство. Введите его здесь — покупатель увидит код сразу.</span>
      </Glass>

      {error && !data ? (
        <ErrorBlock error={error} onRetry={() => void reload()} />
      ) : !data ? (
        <div className="stack section">
          <Skeleton h={210} r="xl" />
          <Skeleton h={210} r="xl" />
        </div>
      ) : list.length === 0 ? (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
          <EmptyState art="key" title="Запросов нет" text="Когда покупатель попросит код, здесь появится карточка и придёт уведомление в боте." />
          <p className="sp-live">
            <span className="sp-live__dot" /> Проверяем каждые несколько секунд
          </p>
        </motion.div>
      ) : (
        <motion.div className="stack section" layout>
          <AnimatePresence initial={true} mode="popLayout">
            {list.map((r, i) => (
              <RequestCard key={r.id} req={r} index={i} now={now} done={!!answered[r.id]} onAnswered={onAnswered} />
            ))}
          </AnimatePresence>
        </motion.div>
      )}
    </div>
  );
}

function RequestCard({ req, index, now, done, onAnswered }: { req: TwoFaRequest; index: number; now: number; done: boolean; onAnswered: (r: TwoFaRequest) => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const total = 5 * 60_000;
  const left = new Date(req.expires_at).getTime() - now;
  const frac = Math.max(0, Math.min(1, left / total));
  const urgent = left < 60_000;

  const send = async (value = code) => {
    if (!/^\d{6}$/.test(value)) {
      setErr("Нужно 6 цифр");
      haptic.error();
      return;
    }
    setBusy(true);
    setErr(undefined);
    try {
      const r = await api.seller.answerTwoFa(req.id, value);
      haptic.success();
      toast.success("Код отправлен покупателю");
      onAnswered({ ...req, ...r, status: "answered" });
    } catch (e) {
      haptic.error();
      setErr(errorMessage(e));
      toast.error(errorMessage(e));
      setCode("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 24, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1, transition: { ...springs.gentle, delay: Math.min(index, 6) * 0.06 } }}
      exit={{ opacity: 0, scale: 0.92, filter: "blur(6px)", transition: { duration: 0.35 } }}
    >
      <Glass radius="xl" refract={false} tint={done ? "lime" : urgent ? "grapefruit" : "neutral"} className={`sp-req ${done ? "is-done" : ""}`}>
        <div className="sp-req__head">
          <div className="sp-req__titles">
            <span className="sp-req__app">{req.app_title ?? "Приложение"}</span>
            <span className="sp-req__meta">
              {req.account_masked} · {req.buyer_label ?? "Покупатель"} · {formatRelative(req.created_at, now)}
            </span>
          </div>
          <div className={`sp-timer ${urgent ? "is-urgent" : ""}`} aria-label={`Осталось ${formatCountdown(left)}`}>
            <svg viewBox="0 0 44 44" aria-hidden="true">
              <circle cx="22" cy="22" r="19" className="sp-timer__track" />
              <circle cx="22" cy="22" r="19" className="sp-timer__arc" style={{ strokeDasharray: 119.4, strokeDashoffset: 119.4 * (1 - frac) }} />
            </svg>
            <span className="t-num">{formatCountdown(left)}</span>
          </div>
        </div>
        <AnimatePresence mode="wait" initial={false}>
          {done ? (
            <motion.div key="done" className="sp-req__done" initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} transition={springs.bouncy}>
              <span className="sp-req__check">
                <Check />
              </span>
              Код у покупателя
            </motion.div>
          ) : (
            <motion.div key="form" className="sp-req__form" exit={{ opacity: 0, y: -6 }}>
              <OtpInput value={code} onChange={(v) => { setCode(v); setErr(undefined); }} onComplete={(v) => void send(v)} autoFocus={index === 0} disabled={busy} error={!!err} size="sm" label={`Код для ${req.app_title ?? "заказа"}`} />
              {err && <p className="sp-login__error sp-login__error--center" role="alert">{err}</p>}
              <GlassButton block size="lg" icon={<Send />} loading={busy} disabled={code.length !== 6} onClick={() => void send()}>
                Отправить
              </GlassButton>
            </motion.div>
          )}
        </AnimatePresence>
      </Glass>
    </motion.div>
  );
}
