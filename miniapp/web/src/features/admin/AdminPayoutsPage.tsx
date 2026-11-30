// Выплаты продавцам (/admin/payouts): новые → в работе → выплачено / отклонено.
// Полные реквизиты — только по кнопке «Показать реквизиты» (отдельный запрос, запись в журнал, скрываются через минуту).

import { useCallback, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { CheckCheck, Eye, Hand, X } from "lucide-react";
import { api, type AdminPayout, type PayoutStatus } from "../../api";
import { EmptyState, Field, Glass, GlassButton, PageHeader, SegmentedControl, SellerAvatar, Skeleton, StarGlyph } from "../../components/ui";
import { useAsync, useInterval } from "../../lib/useAsync";
import { formatDateTime, formatMoney, formatNumber, formatRelative } from "../../lib/format";
import { springs } from "../../lib/motion";
import { ErrorBlock } from "../seller/components/ErrorBlock";
import { ConfirmSheet } from "../seller/components/ConfirmSheet";
import { useAction } from "../seller/components/useAction";
import { MethodIcon, NETWORK_LABEL, PayoutStatusPill } from "../seller/payouts/common";
import { PayoutDetailsSheet } from "./components/PayoutDetailsSheet";
import { fullName, userHandle } from "./components/people";
import "./components/admin.css";
import "../seller/payouts/payouts.css";

type Tab = Exclude<PayoutStatus, "cancelled">;
const TABS: { value: Tab; label: string }[] = [
  { value: "pending", label: "Новые" },
  { value: "processing", label: "В работе" },
  { value: "paid", label: "Выплачено" },
  { value: "rejected", label: "Отклонено" },
];

type Pending = { payout: AdminPayout; kind: "take" | "paid" | "reject" };

export default function AdminPayoutsPage() {
  const [params, setParams] = useSearchParams();
  const fromUrl = params.get("status") as Tab | null;
  const [tab, setTabState] = useState<Tab | null>(TABS.some((t) => t.value === fromUrl) ? fromUrl : null);
  const { data, error, reload, setData } = useAsync((signal) => api.admin.payouts.list(undefined, { signal }), []);
  useInterval(() => void reload(true), 20_000);
  const { run } = useAction();
  const [pending, setPending] = useState<Pending | null>(null);
  const [details, setDetails] = useState<AdminPayout | null>(null);
  const [txRef, setTxRef] = useState("");
  const close = useCallback(() => setPending(null), []);

  const items = useMemo(() => (data?.items ?? []).filter((p) => p.status !== "cancelled"), [data]);
  const counts = useMemo(() => {
    const c: Record<Tab, number> = { pending: 0, processing: 0, paid: 0, rejected: 0 };
    for (const p of items) if (p.status !== "cancelled") c[p.status] += 1;
    return c;
  }, [items]);
  // Без явного выбора — первая вкладка, где есть работа.
  const current: Tab = tab ?? (counts.pending ? "pending" : counts.processing ? "processing" : "pending");
  const setTab = (t: Tab) => {
    setTabState(t);
    setParams(t === "pending" ? {} : { status: t }, { replace: true });
  };
  const shown = useMemo(() => {
    const list = items.filter((p) => p.status === current);
    // Новые — от старых к новым (очередь), остальные — свежие сверху.
    return current === "pending" ? [...list].reverse() : list;
  }, [items, current]);
  const waitingSum = useMemo(() => items.filter((p) => p.status === "pending" || p.status === "processing").reduce((s, p) => s + p.amount, 0), [items]);
  const currency = items[0]?.currency ?? "RUB";

  const replace = (res: AdminPayout) =>
    setData((prev) => ({
      items: (prev?.items ?? []).map((p) => (p.id === res.id ? res : p.seller.id === res.seller.id ? { ...p, seller_available: res.seller_available } : p)),
    }));

  const confirm = async (note: string) => {
    if (!pending) return false;
    const { payout: p, kind } = pending;
    const money = formatMoney(p.amount, p.currency);
    const res = await run(
      `${p.id}:${kind}`,
      () =>
        kind === "take"
          ? api.admin.payouts.take(p.id)
          : kind === "paid"
            ? api.admin.payouts.paid(p.id, { tx_ref: txRef.trim() || undefined, note: note || undefined })
            : api.admin.payouts.reject(p.id, note),
      kind === "take" ? "Заявка в работе" : kind === "paid" ? `Отмечено: ${money} выплачено` : "Заявка отклонена, деньги вернулись продавцу",
    );
    if (!res) {
      void reload(true);
      return false;
    }
    replace(res);
    if (details?.id === res.id && res.status !== "processing" && res.status !== "pending") setDetails(null);
    return true;
  };

  const ask = (payout: AdminPayout, kind: Pending["kind"]) => {
    setTxRef("");
    setPending({ payout, kind });
  };

  return (
    <div className="page">
      <PageHeader
        eyebrow="Администратор"
        title="Выплаты"
        subtitle={data ? (counts.pending + counts.processing ? `Ждут перевода: ${formatMoney(waitingSum, currency)}` : "Все заявки обработаны") : " "}
      >
        <div className="h-scroll pw-tabs">
          <SegmentedControl label="Статус заявок" block={false} options={TABS.map((t) => ({ value: t.value, label: t.label, badge: counts[t.value] || undefined }))} value={current} onChange={setTab} />
        </div>
      </PageHeader>

      {error && !data ? (
        <ErrorBlock error={error} onRetry={() => void reload()} />
      ) : !data ? (
        <div className="stack">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} h={210} r="xl" />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <EmptyState
          art="orders"
          title={current === "pending" ? "Новых заявок нет" : current === "processing" ? "В работе пусто" : current === "paid" ? "Выплат пока не было" : "Отклонённых нет"}
          text={current === "pending" ? "Когда продавец попросит вывод, заявка появится здесь." : undefined}
        />
      ) : (
        <motion.div className="stack" layout>
          <AnimatePresence initial={true} mode="popLayout">
            {shown.map((p, i) => (
              <motion.div
                key={p.id}
                layout
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0, transition: { ...springs.gentle, delay: Math.min(i, 8) * 0.04 } }}
                exit={{ opacity: 0, x: 40, scale: 0.96, transition: { duration: 0.2 } }}
              >
                <PayoutCard payout={p} onDetails={() => setDetails(p)} onTake={() => ask(p, "take")} onPaid={() => ask(p, "paid")} onReject={() => ask(p, "reject")} />
              </motion.div>
            ))}
          </AnimatePresence>
        </motion.div>
      )}

      <PayoutDetailsSheet payout={details} onClose={() => setDetails(null)} />

      <ConfirmSheet
        open={pending?.kind === "take"}
        onClose={close}
        title="Взять в работу?"
        text={pending && <>Заявка {pending.payout.seller.display_name} на <b>{formatMoney(pending.payout.amount, pending.payout.currency)}</b> перейдёт во вкладку «В работе». Продавец уже не сможет её отменить.</>}
        confirmLabel="Взять в работу"
        tone="primary"
        onConfirm={confirm}
      />
      <ConfirmSheet
        open={pending?.kind === "paid"}
        onClose={close}
        title="Деньги отправлены?"
        text={pending && <>Продавец {pending.payout.seller.display_name} получит сообщение, что выплата <b>{formatMoney(pending.payout.amount, pending.payout.currency)}</b> отправлена.</>}
        confirmLabel="Выплачено"
        tone="success"
        note={{ label: "Комментарий", min: 0, max: 300, placeholder: "Необязательно" }}
        onConfirm={confirm}
      >
        <Field
          label={pending?.payout.method === "crypto" ? "Хеш транзакции" : "Номер операции"}
          hint="Необязательно — продавец увидит его в истории"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={200}
          className={pending?.payout.method === "crypto" ? "pw-mono-field" : undefined}
          value={txRef}
          onChange={(e) => setTxRef(e.target.value)}
        />
      </ConfirmSheet>
      <ConfirmSheet
        open={pending?.kind === "reject"}
        onClose={close}
        title="Отклонить заявку?"
        text={pending && <>{formatMoney(pending.payout.amount, pending.payout.currency)} вернутся в доступный баланс продавца. Причину он увидит в истории и в сообщении от бота.</>}
        confirmLabel="Отклонить"
        tone="danger"
        note={{ label: "Причина", min: 3, max: 300, placeholder: "Например: номер не привязан к выбранному банку" }}
        onConfirm={confirm}
      />
    </div>
  );
}

function PayoutCard({ payout: p, onDetails, onTake, onPaid, onReject }: { payout: AdminPayout; onDetails: () => void; onTake: () => void; onPaid: () => void; onReject: () => void }) {
  const open = p.status === "pending" || p.status === "processing";
  const sub = p.method === "sbp" ? (p.bank_name ? `Банк: ${p.bank_name}` : "СБП") : p.method === "crypto" ? (p.network ? `Сеть: ${NETWORK_LABEL[p.network]}` : "Крипта") : "Банковская карта";
  return (
    <Glass radius="xl" refract={false} tint={p.status === "pending" ? "sun" : "neutral"} className={`pw-admin ${p.status === "pending" ? "is-new" : ""}`}>
      <div className="pw-admin__head">
        <SellerAvatar name={p.seller.display_name} size={40} />
        <div className="pw-admin__who">
          <span className="pw-admin__seller">{p.seller.display_name}</span>
          <span className="pw-admin__sub">
            {fullName(p.user)} · {userHandle(p.user)}
          </span>
        </div>
        <PayoutStatusPill status={p.status} />
      </div>

      <div className="pw-admin__amount">
        <span className="pw-admin__sum t-num">
          {p.currency === "XTR" && <StarGlyph size={24} />}
          {formatNumber(p.amount)}
          {p.currency === "RUB" && <small>₽</small>}
        </span>
        <span className="pw-admin__left">
          {open ? "Ещё доступно" : "Доступно сейчас"}
          <br />
          <b className="t-num">{formatMoney(p.seller_available, p.currency)}</b>
        </span>
      </div>

      <div className="pw-admin__dest">
        <MethodIcon method={p.method} size={36} />
        <div className="pw-admin__dest-body">
          <span className="pw-admin__dest-title">{p.destination_label}</span>
          <span className="pw-admin__dest-sub">
            {sub} · {open ? formatRelative(p.created_at) : formatDateTime(p.created_at)}
          </span>
        </div>
      </div>

      {p.status === "rejected" && p.note && (
        <blockquote className="pw-note">
          <span>Причина отказа</span>
          {p.note}
        </blockquote>
      )}
      {p.status === "paid" && (p.tx_ref || p.note) && (
        <blockquote className="pw-note pw-note--ok">
          <span>{p.processed_at ? `Выплачено ${formatDateTime(p.processed_at)}` : "Выплачено"}</span>
          {p.tx_ref && <span className={`pw-note__ref ${p.method === "crypto" ? "t-mono" : ""}`}>{p.tx_ref}</span>}
          {p.note}
        </blockquote>
      )}

      {open && (
        <div className="pw-admin__actions">
          <GlassButton variant="glass" icon={<Eye />} className="is-wide" onClick={onDetails}>
            Показать реквизиты
          </GlassButton>
          {p.status === "pending" ? (
            <GlassButton icon={<Hand />} onClick={onTake}>
              Взять в работу
            </GlassButton>
          ) : (
            <GlassButton variant="success" icon={<CheckCheck />} onClick={onPaid}>
              Выплачено
            </GlassButton>
          )}
          <GlassButton variant="ghost" icon={<X />} className="sp-danger-ghost" onClick={onReject}>
            Отклонить
          </GlassButton>
        </div>
      )}
    </Glass>
  );
}
