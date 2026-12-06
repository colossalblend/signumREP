// Выводы продавца (/seller/payouts): доступно к выводу, история заявок, отмена ждущей заявки.
// «Вывести» открывает WithdrawSheet (сумма → реквизиты → проверка).

import { useCallback, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AnimatePresence, m as motion } from "motion/react";
import { ArrowUpRight, Check, Copy, X } from "lucide-react";
import { api, type PayoutRequest } from "../../api";
import { AnimatedNumber, EmptyState, Glass, GlassButton, PageHeader, Skeleton, StarGlyph, copyText, toast, useCurrency } from "../../components/ui";
import { useAsync, useInterval } from "../../lib/useAsync";
import { formatDateTime, formatMoney, plural } from "../../lib/format";
import { rise, springs } from "../../lib/motion";
import { haptic } from "../../lib/telegram";
import { ErrorBlock } from "./components/ErrorBlock";
import { ConfirmSheet } from "./components/ConfirmSheet";
import { useAction } from "./components/useAction";
import { WithdrawSheet } from "./payouts/WithdrawSheet";
import { MethodIcon, PayoutStatusPill } from "./payouts/common";
import "./components/seller.css";
import "./payouts/payouts.css";

export default function SellerPayoutsPage() {
  const currency = useCurrency();
  const [params, setParams] = useSearchParams();
  const dash = useAsync((signal) => api.seller.dashboard({ signal }), []);
  const list = useAsync((signal) => api.seller.payouts.list({ signal }), []);
  useInterval(() => {
    void dash.reload(true);
    void list.reload(true);
  }, 20_000);
  const [withdraw, setWithdraw] = useState(params.get("withdraw") === "1");
  const [cancelling, setCancelling] = useState<PayoutRequest | null>(null);
  const { run } = useAction();

  const closeWithdraw = useCallback(() => {
    setWithdraw(false);
    if (params.get("withdraw")) setParams({}, { replace: true });
  }, [params, setParams]);

  const refresh = useCallback(() => {
    void dash.reload(true);
    void list.reload(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const confirmCancel = async () => {
    if (!cancelling) return false;
    const res = await run(`cancel:${cancelling.id}`, () => api.seller.payouts.cancel(cancelling.id), "Заявка отменена, деньги снова доступны");
    if (!res) return false;
    list.setData((prev) => ({ items: (prev?.items ?? []).map((p) => (p.id === res.id ? res : p)) }));
    void dash.reload(true);
    return true;
  };

  const d = dash.data;
  const items = list.data?.items ?? [];
  const waiting = items.filter((p) => p.status === "pending" || p.status === "processing").length;

  return (
    <div className="page">
      <PageHeader eyebrow="Продажи" title="Вывод денег" subtitle={list.data ? (items.length ? `${items.length} ${plural(items.length, "заявка", "заявки", "заявок")}${waiting ? `, ${waiting} в обработке` : ""}` : "Заявок пока не было") : " "} />

      {dash.error && !d ? (
        <ErrorBlock error={dash.error} onRetry={() => void dash.reload()} />
      ) : !d ? (
        <Skeleton h={196} r="xl" />
      ) : (
        <motion.div {...rise(0)}>
          <Glass className="pw-top" radius="xl" tint="tangerine">
            <div className="pw-top__row">
              <div>
                <div className="pw-top__label">Можно вывести</div>
                <div className="pw-top__value t-num">
                  {currency === "XTR" && <StarGlyph size={28} />}
                  <AnimatedNumber value={d.balance} />
                  {currency === "RUB" && <span className="pw-top__rub">₽</span>}
                </div>
              </div>
              <GlassButton icon={<ArrowUpRight />} onClick={() => setWithdraw(true)}>
                Вывести
              </GlassButton>
            </div>
            <div className="pw-top__stats">
              <span className="pw-top__stat">
                В заявках
                <b className="t-num">{formatMoney(d.payout_reserved, currency)}</b>
              </span>
              <span className="pw-top__stat">
                Выведено
                <b className="t-num">{formatMoney(d.withdrawn_total, currency)}</b>
              </span>
            </div>
          </Glass>
        </motion.div>
      )}

      <section className="section">
        <h2 className="section-title">История</h2>
        {list.error && !list.data ? (
          <ErrorBlock compact error={list.error} onRetry={() => void list.reload()} />
        ) : !list.data ? (
          <div className="stack">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} h={92} r="xl" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <EmptyState compact art="orders" title="Выводов пока не было" text="Когда отправите заявку, она появится здесь." />
        ) : (
          <motion.div className="stack" layout>
            <AnimatePresence initial={true}>
              {items.map((p, i) => (
                <motion.div
                  key={p.id}
                  layout
                  initial={{ opacity: 0, y: 14 }}
                  animate={{ opacity: 1, y: 0, transition: { ...springs.gentle, delay: Math.min(i, 10) * 0.04 } }}
                  exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.15 } }}
                >
                  <PayoutItem payout={p} onCancel={() => setCancelling(p)} />
                </motion.div>
              ))}
            </AnimatePresence>
          </motion.div>
        )}
      </section>

      <WithdrawSheet open={withdraw} onClose={closeWithdraw} onCreated={(p) => (list.setData((prev) => ({ items: [p, ...(prev?.items ?? [])] })), refresh())} />

      <ConfirmSheet
        open={!!cancelling}
        onClose={() => setCancelling(null)}
        title="Отменить заявку?"
        text={cancelling && <>Деньги ({formatMoney(cancelling.amount, cancelling.currency)}) вернутся в доступный баланс. Потом можно отправить новую заявку.</>}
        confirmLabel="Отменить заявку"
        tone="danger"
        onConfirm={confirmCancel}
      />
    </div>
  );
}

function PayoutItem({ payout: p, onCancel }: { payout: PayoutRequest; onCancel: () => void }) {
  const closed = p.status === "rejected" || p.status === "cancelled";
  const meta = `Заявка от ${formatDateTime(p.created_at)}`;
  return (
    <Glass radius="xl" refract={false} className={`pw-item ${closed ? "is-closed" : ""}`}>
      <div className="pw-item__top">
        <MethodIcon method={p.method} network={p.network} />
        <div className="pw-item__titles">
          <span className="pw-item__dest">{p.destination_label}</span>
          <span className="pw-item__meta">{meta}</span>
          {p.processed_at && (p.status === "paid" || p.status === "rejected") && <span className="pw-item__meta">{p.status === "paid" ? "Выплачено" : "Отклонено"} {formatDateTime(p.processed_at)}</span>}
        </div>
        <div className="pw-item__trail">
          <span className="pw-item__amount t-num">{formatMoney(p.amount, p.currency)}</span>
          <PayoutStatusPill status={p.status} />
        </div>
      </div>
      {p.status === "rejected" && p.note && (
        <blockquote className="pw-note">
          <span>Причина</span>
          {p.note}
        </blockquote>
      )}
      {p.status === "paid" && p.tx_ref && <TxRef value={p.tx_ref} crypto={p.method === "crypto"} />}
      {p.status === "paid" && p.note && (
        <blockquote className="pw-note pw-note--ok">
          <span>Комментарий</span>
          {p.note}
        </blockquote>
      )}
      {p.status === "pending" && (
        <div className="pw-item__actions">
          <GlassButton variant="ghost" size="sm" icon={<X />} className="sp-danger-ghost" onClick={onCancel}>
            Отменить
          </GlassButton>
        </div>
      )}
    </Glass>
  );
}

function TxRef({ value, crypto }: { value: string; crypto: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (await copyText(value)) {
      haptic.success();
      setCopied(true);
      toast.success("Скопировано", { silent: true });
      window.setTimeout(() => setCopied(false), 1500);
    } else toast.error("Не удалось скопировать");
  };
  return (
    <div className="pw-ref">
      <span className="pw-ref__k">{crypto ? "Транзакция" : "Номер операции"}</span>
      <span className={`pw-ref__v ${crypto ? "t-mono" : ""}`}>{value}</span>
      {crypto && (
        <motion.button type="button" className="pw-ref__copy" aria-label="Копировать номер транзакции" whileTap={{ scale: 0.88 }} transition={springs.press} onClick={() => void copy()}>
          {copied ? <Check /> : <Copy />}
        </motion.button>
      )}
    </div>
  );
}
