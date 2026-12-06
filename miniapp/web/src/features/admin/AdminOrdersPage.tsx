// Заказы и споры (/admin/orders): фильтр по статусу, споры с причиной,
// «Вернуть деньги» и «Закрыть в пользу продавца» — с комментарием и подтверждением.

import { useCallback, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AnimatePresence, m as motion } from "motion/react";
import { Gavel, Undo2 } from "lucide-react";
import { api, type AdminOrder, type OrderStatus } from "../../api";
import { AppIcon, Chip, EmptyState, Glass, GlassButton, PageHeader, Price, Skeleton, StatusPill, useCurrency } from "../../components/ui";
import { useAsync, useInterval } from "../../lib/useAsync";
import { formatDateTime, formatMoney } from "../../lib/format";
import { springs } from "../../lib/motion";
import { ErrorBlock } from "../seller/components/ErrorBlock";
import { ConfirmSheet } from "../seller/components/ConfirmSheet";
import { useAction } from "../seller/components/useAction";
import { fullName } from "./components/people";
import "./components/admin.css";

type Filter = "all" | OrderStatus;
const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "Все" },
  { value: "disputed", label: "Споры" },
  { value: "paid", label: "Оплачены" },
  { value: "delivered", label: "Устанавливаются" },
  { value: "pending_payment", label: "Ждут оплаты" },
  { value: "completed", label: "Готово" },
  { value: "refunded", label: "Возвраты" },
  { value: "expired", label: "Не оплачены" },
];
const REFUNDABLE: OrderStatus[] = ["paid", "delivered", "disputed"];

export default function AdminOrdersPage() {
  const currency = useCurrency();
  const [params, setParams] = useSearchParams();
  const initial = (params.get("status") as Filter) || "all";
  const [filter, setFilterState] = useState<Filter>(FILTERS.some((f) => f.value === initial) ? initial : "all");
  const setFilter = (f: Filter) => {
    setFilterState(f);
    setParams(f === "all" ? {} : { status: f }, { replace: true });
  };
  const { data, error, reload, setData } = useAsync((signal) => api.admin.orders(undefined, { signal }), []);
  useInterval(() => void reload(true), 20_000);
  const { run } = useAction();
  const [pending, setPending] = useState<{ order: AdminOrder; kind: "refund" | "resolve" } | null>(null);
  const close = useCallback(() => setPending(null), []);

  const items = data?.items ?? [];
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: items.length };
    for (const o of items) c[o.status] = (c[o.status] ?? 0) + 1;
    return c;
  }, [items]);
  // Споры — всегда сверху.
  const shown = useMemo(() => {
    const list = items.filter((o) => filter === "all" || o.status === filter);
    return [...list].sort((a, b) => Number(b.status === "disputed") - Number(a.status === "disputed"));
  }, [items, filter]);

  const confirm = async (note: string) => {
    if (!pending) return false;
    const { order, kind } = pending;
    const res = await run(`${order.id}:${kind}`, () => (kind === "refund" ? api.admin.refund(order.id, note) : api.admin.resolve(order.id, note)), kind === "refund" ? `Деньги вернули: ${formatMoney(order.price, currency)}` : "Спор закрыт в пользу продавца");
    if (!res) return false;
    setData((prev) => ({ items: (prev?.items ?? []).map((o) => (o.id === res.id ? res : o)) }));
    return true;
  };

  return (
    <div className="page">
      <PageHeader eyebrow="Администратор" title="Заказы" subtitle={data ? (counts.disputed ? `${counts.disputed} в споре · ${items.length} всего` : `${items.length} всего, споров нет`) : " "}>
        <div className="h-scroll ap-chips">
          {FILTERS.filter((f) => f.value === "all" || counts[f.value] || f.value === filter).map((f) => (
            <Chip key={f.value} selected={filter === f.value} count={counts[f.value] ?? 0} onClick={() => setFilter(f.value)}>
              {f.label}
            </Chip>
          ))}
        </div>
      </PageHeader>

      {error && !data ? (
        <ErrorBlock error={error} onRetry={() => void reload()} />
      ) : !data ? (
        <div className="stack">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} h={120} r="xl" />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <EmptyState art="orders" title={filter === "disputed" ? "Споров нет" : "Заказов нет"} text={filter === "disputed" ? "Когда покупатель сообщит о проблеме, спор появится здесь." : undefined} />
      ) : (
        <motion.div className="stack" layout>
          <AnimatePresence initial={true}>
            {shown.slice(0, 80).map((o, i) => (
              <motion.div
                key={o.id}
                layout
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0, transition: { ...springs.gentle, delay: Math.min(i, 10) * 0.035 } }}
                exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.15 } }}
              >
                <OrderCard order={o} onRefund={() => setPending({ order: o, kind: "refund" })} onResolve={() => setPending({ order: o, kind: "resolve" })} />
              </motion.div>
            ))}
          </AnimatePresence>
        </motion.div>
      )}

      <ConfirmSheet
        open={!!pending}
        onClose={close}
        title={pending?.kind === "refund" ? "Вернуть деньги?" : "Закрыть спор?"}
        text={
          pending &&
          (pending.kind === "refund" ? (
            <>
              Покупатель {fullName(pending.order.buyer)} получит <b>{formatMoney(pending.order.price, currency)}</b> за «{pending.order.app_title}». Отменить возврат нельзя.
            </>
          ) : (
            <>
              Заказ «{pending.order.app_title}» станет выполненным, деньги получит {pending.order.seller_name}.
            </>
          ))
        }
        confirmLabel={pending?.kind === "refund" ? `Вернуть ${pending ? formatMoney(pending.order.price, currency) : ""}` : "Закрыть в пользу продавца"}
        tone={pending?.kind === "refund" ? "danger" : "primary"}
        note={{ label: pending?.kind === "refund" ? "Причина возврата" : "Решение", min: 3, max: 500, placeholder: pending?.kind === "refund" ? "Например: код так и не пришёл" : "Например: установка прошла, покупатель не ответил" }}
        onConfirm={confirm}
      />
    </div>
  );
}

function OrderCard({ order: o, onRefund, onResolve }: { order: AdminOrder; onRefund: () => void; onResolve: () => void }) {
  const dispute = o.status === "disputed";
  return (
    <Glass radius="xl" refract={false} tint={dispute ? "grapefruit" : "neutral"} className={`ap-order ${dispute ? "is-dispute" : ""}`}>
      <div className="ap-order__top">
        <AppIcon app={{ title: o.app_title, color: o.app_color }} size={44} shadow={false} />
        <div className="ap-order__titles">
          <span className="ap-order__app">{o.app_title}</span>
          <span className="ap-order__meta">
            {o.seller_name} · {o.account_masked}
          </span>
          <span className="ap-order__meta">
            {fullName(o.buyer)} · {formatDateTime(o.created_at)}
          </span>
        </div>
        <div className="ap-order__trail">
          <Price amount={o.price} size="sm" />
          <StatusPill status={o.status} size="sm" />
        </div>
      </div>
      {o.dispute_reason && (
        <blockquote className={`ap-reason ${dispute ? "" : "is-past"}`}>
          <span>{dispute ? "Причина спора" : "Был спор"}</span>
          {o.dispute_reason}
        </blockquote>
      )}
      {dispute ? (
        <div className="ap-order__actions">
          <GlassButton variant="danger" block icon={<Undo2 />} onClick={onRefund}>
            Вернуть деньги
          </GlassButton>
          <GlassButton variant="glass" block icon={<Gavel />} onClick={onResolve}>
            Закрыть в пользу продавца
          </GlassButton>
        </div>
      ) : REFUNDABLE.includes(o.status) ? (
        <div className="ap-order__actions ap-order__actions--one">
          <GlassButton variant="ghost" size="sm" icon={<Undo2 />} onClick={onRefund}>
            Вернуть деньги
          </GlassButton>
        </div>
      ) : null}
    </Glass>
  );
}
