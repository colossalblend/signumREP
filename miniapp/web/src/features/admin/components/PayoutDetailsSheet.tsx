// Полные реквизиты выплаты для админа. Запрашиваются при открытии (POST …/details — запись в журнал),
// живут только в состоянии этого шита: прячутся через 60 с, при уходе приложения в фон и при закрытии.

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { m as motion } from "motion/react";
import { Check, Copy, EyeOff } from "lucide-react";
import { api, errorMessage } from "../../../api";
import type { AdminPayout, PayoutDetails } from "../../../api/types";
import { EmptyState, GlassButton, Sheet, Skeleton, copyText, toast } from "../../../components/ui";
import { formatMoney } from "../../../lib/format";
import { springs } from "../../../lib/motion";
import { haptic } from "../../../lib/telegram";
import { BankAvatar, MethodIcon, NETWORK_LABEL } from "../../seller/payouts/common";
import { formatCardNumber, formatPhone } from "../../seller/payouts/validate";
import "../../seller/payouts/payouts.css";

const VISIBLE_MS = 60_000;

export function PayoutDetailsSheet({ payout, onClose }: { payout: AdminPayout | null; onClose: () => void }) {
  const [details, setDetails] = useState<PayoutDetails | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [deadline, setDeadline] = useState<number | null>(null);
  const open = !!payout;
  const payoutId = payout?.id ?? null;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const load = useCallback(async (id: string, signal?: AbortSignal) => {
    setError(null);
    setDetails(null);
    try {
      const d = await api.admin.payouts.details(id, { signal });
      if (signal?.aborted) return;
      setDetails(d);
      setDeadline(Date.now() + VISIBLE_MS);
    } catch (e) {
      if (!signal?.aborted) setError(e);
    }
  }, []);

  useEffect(() => {
    if (!payoutId) {
      setDetails(null);
      setDeadline(null);
      setError(null);
      return;
    }
    const ctrl = new AbortController();
    void load(payoutId, ctrl.signal);
    return () => {
      ctrl.abort();
      setDetails(null);
    };
  }, [payoutId, load]);

  // Через минуту — прячем и закрываем.
  useEffect(() => {
    if (!deadline) return;
    const t = window.setTimeout(() => {
      setDetails(null);
      setDeadline(null);
      toast.info("Реквизиты скрыты", { silent: true });
      onCloseRef.current();
    }, Math.max(0, deadline - Date.now()));
    return () => window.clearTimeout(t);
  }, [deadline]);

  // Ушли из приложения — сразу прячем.
  useEffect(() => {
    if (!open) return;
    const onVis = () => {
      if (document.visibilityState === "hidden") {
        setDetails(null);
        setDeadline(null);
        onCloseRef.current();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [open]);

  const close = () => {
    setDetails(null);
    setDeadline(null);
    onClose();
  };

  return (
    <Sheet
      open={open}
      onClose={close}
      title="Реквизиты"
      subtitle={payout ? `${payout.seller.display_name} · ${formatMoney(payout.amount, payout.currency)}` : undefined}
      footer={
        <GlassButton variant="glass" size="lg" block icon={<EyeOff />} onClick={close}>
          Скрыть
        </GlassButton>
      }
    >
      <div className="pw-details">
        {error ? (
          <EmptyState compact art="error" title="Не получилось открыть" text={errorMessage(error)} action={payout ? <GlassButton variant="glass" onClick={() => void load(payout.id)}>Повторить</GlassButton> : undefined} />
        ) : !details || !payout ? (
          <>
            <Skeleton h={62} r="md" />
            <Skeleton h={62} r="md" />
            <Skeleton h={62} r="md" />
          </>
        ) : (
          <>
            {deadline && (
              <div className="pw-details__timer" aria-hidden="true">
                <motion.span key={deadline} initial={{ scaleX: 1 }} animate={{ scaleX: 0 }} transition={{ duration: VISIBLE_MS / 1000, ease: "linear" }} />
              </div>
            )}
            {details.method === "card" && (
              <>
                <DetailRow lead={<MethodIcon method="card" size={36} />} label="Номер карты" value={formatCardNumber(details.card_number ?? "")} copy={details.card_number ?? ""} variant="card" />
                {details.card_holder && <DetailRow label="Имя на карте" value={details.card_holder} />}
              </>
            )}
            {details.method === "sbp" && (
              <>
                <DetailRow lead={<MethodIcon method="sbp" size={36} />} label="Телефон" value={formatPhone(details.sbp_phone ?? "")} copy={details.sbp_phone ?? ""} variant="card" />
                <DetailRow lead={<BankAvatar name={details.sbp_bank_name ?? "Банк"} />} label="Банк" value={details.sbp_bank_name ?? "—"} copy={details.sbp_bank_name} />
                <DetailRow label="Получатель" value={details.sbp_recipient ?? "—"} copy={details.sbp_recipient} />
              </>
            )}
            {details.method === "crypto" && (
              <>
                <DetailRow lead={<MethodIcon method="crypto" size={36} />} label="Сеть" value={details.crypto_network ? NETWORK_LABEL[details.crypto_network] : "—"} />
                <DetailRow label="Адрес" value={details.crypto_address ?? ""} copy={details.crypto_address} variant="mono" />
                {details.crypto_memo && <DetailRow label="Комментарий (memo)" value={details.crypto_memo} copy={details.crypto_memo} variant="mono" />}
              </>
            )}
            <p className="pw-details__note">Скроются через минуту. Каждое открытие записывается в журнал.</p>
          </>
        )}
      </div>
    </Sheet>
  );
}

function DetailRow({ label, value, copy, lead, variant }: { label: string; value: string; copy?: string; lead?: ReactNode; variant?: "mono" | "card" }) {
  const [done, setDone] = useState(false);
  const doCopy = async () => {
    if (!copy) return;
    if (await copyText(copy, { sensitive: true })) {
      haptic.success();
      setDone(true);
      toast.success("Скопировано", { silent: true, description: "Через минуту уберём из буфера" });
      window.setTimeout(() => setDone(false), 1500);
    } else toast.error("Не удалось скопировать");
  };
  return (
    <div className="pw-detail">
      {lead}
      <div className="pw-detail__body">
        <span className="pw-detail__k">{label}</span>
        <span className={`pw-detail__v ${variant === "mono" ? "is-mono" : variant === "card" ? "is-card" : ""}`}>{value}</span>
      </div>
      {copy && (
        <motion.button type="button" className={`pw-detail__copy ${done ? "is-done" : ""}`} aria-label={`Копировать: ${label}`} whileTap={{ scale: 0.88 }} transition={springs.press} onClick={() => void doCopy()}>
          {done ? <Check /> : <Copy />}
        </motion.button>
      )}
    </div>
  );
}
