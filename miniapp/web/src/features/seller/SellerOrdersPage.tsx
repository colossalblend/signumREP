// Продажи (/seller/orders): активные, завершённые и споры.

import { useMemo, useState } from "react";
import { AnimatePresence, m as motion } from "motion/react";
import { api, type OrderStatus, type SellerOrder } from "../../api";
import { AppIcon, EmptyState, Glass, PageHeader, Price, SegmentedControl, SkeletonRow, StatusPill } from "../../components/ui";
import { useAsync, useInterval } from "../../lib/useAsync";
import { formatDate, formatDateTime, formatTime } from "../../lib/format";
import { springs } from "../../lib/motion";
import { ErrorBlock } from "./components/ErrorBlock";
import "./components/seller.css";

type Tab = "active" | "done" | "disputes";
const GROUPS: Record<Tab, OrderStatus[]> = {
  active: ["pending_payment", "paid", "delivered"],
  done: ["completed", "refunded", "expired"],
  disputes: ["disputed"],
};

function dayKey(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const y = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return "Сегодня";
  if (d.toDateString() === y.toDateString()) return "Вчера";
  return formatDate(iso);
}

export default function SellerOrdersPage() {
  const { data, error, reload } = useAsync((signal) => api.seller.orders({ signal }), []);
  useInterval(() => void reload(true), 15_000);
  const [tab, setTab] = useState<Tab>("active");
  const items = data?.items ?? [];
  const counts = useMemo(() => {
    const c: Record<Tab, number> = { active: 0, done: 0, disputes: 0 };
    for (const o of items) for (const t of Object.keys(GROUPS) as Tab[]) if (GROUPS[t].includes(o.status)) c[t]++;
    return c;
  }, [items]);
  const groups = useMemo(() => {
    const out: { day: string; items: SellerOrder[] }[] = [];
    for (const o of items.filter((x) => GROUPS[tab].includes(x.status))) {
      const k = dayKey(o.created_at);
      const g = out.find((x) => x.day === k);
      if (g) g.items.push(o);
      else out.push({ day: k, items: [o] });
    }
    return out;
  }, [items, tab]);

  return (
    <div className="page">
      <PageHeader eyebrow="Продажи" title="Заказы" subtitle={data ? `${items.length} всего` : " "}>
        <SegmentedControl<Tab>
          label="Статус заказов"
          value={tab}
          onChange={setTab}
          options={[
            { value: "active", label: "Активные", badge: counts.active || undefined },
            { value: "done", label: "Завершённые" },
            { value: "disputes", label: "Споры", badge: counts.disputes || undefined },
          ]}
        />
      </PageHeader>

      {error && !data ? (
        <ErrorBlock error={error} onRetry={() => void reload()} />
      ) : !data ? (
        <Glass className="list-group section" radius="xl" refract={false}>
          {[0, 1, 2, 3, 4].map((i) => (
            <SkeletonRow key={i} icon={44} />
          ))}
        </Glass>
      ) : (
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={tab} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6, transition: { duration: 0.12 } }} transition={springs.gentle}>
            {groups.length === 0 ? (
              <EmptyState
                art="orders"
                title={tab === "active" ? "Активных заказов нет" : tab === "disputes" ? "Споров нет" : "Пока пусто"}
                text={tab === "active" ? "Новые заказы появятся здесь, а бот пришлёт уведомление." : tab === "disputes" ? "Если покупатель сообщит о проблеме, заказ окажется здесь." : "Закрытые заказы будут здесь."}
              />
            ) : (
              groups.map((g, gi) => (
                <section className="section" key={g.day}>
                  <h2 className="section-title">{g.day}</h2>
                  <Glass className="list-group" radius="xl" refract={false}>
                    {g.items.map((o, i) => (
                      <motion.div key={o.id} className={`list-row sp-order ${o.status === "disputed" ? "is-dispute" : ""}`} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ ...springs.gentle, delay: Math.min(gi * 3 + i, 12) * 0.035 }}>
                        <AppIcon app={{ title: o.app_title, color: o.app_color }} size={44} shadow={false} />
                        <span className="list-row__body">
                          <span className="list-row__title">{o.app_title}</span>
                          <span className="list-row__subtitle">
                            {o.account_masked} · {o.buyer_label}
                          </span>
                          <span className="sp-order__date">{o.paid_at ? `оплачен ${formatDateTime(o.paid_at)}` : `создан ${formatTime(o.created_at)}`}</span>
                        </span>
                        <span className="sp-order__trail">
                          <Price amount={o.price} size="sm" />
                          <StatusPill status={o.status} size="sm" />
                        </span>
                      </motion.div>
                    ))}
                  </Glass>
                </section>
              ))
            )}
          </motion.div>
        </AnimatePresence>
      )}
    </div>
  );
}
