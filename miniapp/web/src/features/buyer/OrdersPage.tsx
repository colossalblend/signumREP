// Заказы (/orders): «Активные» и «Завершённые», статусы, пустое состояние с переходом в каталог.

import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { m as motion } from "motion/react";
import { ChevronRight, RefreshCw } from "lucide-react";
import { api } from "../../api";
import type { Order } from "../../api/types";
import { AppIcon, EmptyState, Glass, GlassButton, PageHeader, Price, SkeletonRow, StatusPill } from "../../components/ui";
import { formatCountdown, formatRelative } from "../../lib/format";
import { useAsync, useNow } from "../../lib/useAsync";
import { haptic } from "../../lib/telegram";
import { springs } from "../../lib/motion";
import { isActiveStatus } from "./lib";
import "./buyer.css";

export default function OrdersPage() {
  const navigate = useNavigate();
  const { data, loading, error, reload } = useAsync((signal) => api.orders.list({ signal }), []);
  const now = useNow(1000);
  const [active, done] = useMemo(() => {
    const items = data?.items ?? [];
    return [items.filter((o) => isActiveStatus(o.status)), items.filter((o) => !isActiveStatus(o.status))];
  }, [data]);

  let body;
  if (error && !data) {
    body = (
      <EmptyState
        art="error"
        title="Не получилось загрузить заказы"
        text="Проверьте интернет и попробуйте ещё раз."
        action={
          <GlassButton variant="glass" icon={<RefreshCw />} onClick={() => reload()}>
            Повторить
          </GlassButton>
        }
      />
    );
  } else if (loading && !data) {
    body = (
      <Glass className="list-group card-pad" radius="xl" refract={false} aria-busy="true">
        {[0, 1, 2, 3].map((i) => (
          <SkeletonRow key={i} />
        ))}
      </Glass>
    );
  } else if (!active.length && !done.length) {
    body = (
      <EmptyState
        art="orders"
        title="Заказов пока нет"
        text="Выберите приложение в Маркете — заказ появится здесь."
        action={<GlassButton onClick={() => navigate("/")}>Открыть Маркет</GlassButton>}
      />
    );
  } else {
    let i = 0;
    body = (
      <>
        {active.length > 0 && (
          <section className="orders-group" aria-labelledby="og-active">
            <div className="section-title">
              <h2 id="og-active" className="t-h3">
                Активные
              </h2>
              <span className="orders-count t-num">{active.length}</span>
            </div>
            <Glass className="list-group" radius="xl" refract={false}>
              {active.map((o) => (
                <OrderRow key={o.id} order={o} index={i++} now={now} onOpen={() => navigate(`/orders/${o.id}`)} />
              ))}
            </Glass>
          </section>
        )}
        {done.length > 0 && (
          <section className="orders-group" aria-labelledby="og-done">
            <div className="section-title">
              <h2 id="og-done" className="t-h3">
                Завершённые
              </h2>
              <span className="orders-count t-num">{done.length}</span>
            </div>
            <Glass className="list-group" radius="xl" refract={false}>
              {done.map((o) => (
                <OrderRow key={o.id} order={o} index={i++} now={now} onOpen={() => navigate(`/orders/${o.id}`)} />
              ))}
            </Glass>
          </section>
        )}
      </>
    );
  }

  return (
    <div className="page has-tabbar">
      <PageHeader eyebrow="Покупки" title="Заказы" />
      {body}
    </div>
  );
}

function hintOf(o: Order, now: number): string {
  if (o.status === "pending_payment" && o.pay_until) {
    const left = new Date(o.pay_until).getTime() - now;
    return left > 0 ? `Оплатить за ${formatCountdown(left)}` : "Время на оплату вышло";
  }
  if ((o.status === "paid" || o.status === "delivered") && o.access_until) {
    const left = new Date(o.access_until).getTime() - now;
    if (left > 3_600_000) return `Доступ ещё ${Math.floor(left / 3_600_000)} ч`;
    if (left > 0) return `Доступ ещё ${formatCountdown(left)}`;
  }
  return `${o.seller.display_name} · ${formatRelative(o.created_at, now)}`;
}

function OrderRow({ order, index, now, onOpen }: { order: Order; index: number; now: number; onOpen: () => void }) {
  const urgent = order.status === "pending_payment" || order.status === "paid" || order.status === "delivered";
  return (
    <motion.button
      type="button"
      className="order-row"
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...springs.gentle, delay: Math.min(index, 10) * 0.04 }}
      whileTap={{ scale: 0.98 }}
      onClick={() => {
        haptic.tap();
        onOpen();
      }}
    >
      <AppIcon app={order.app} size={50} />
      <span className="order-row__body">
        <span className="order-row__title">{order.app.title}</span>
        <span className={`order-row__hint t-num ${urgent ? "is-urgent" : ""}`}>{hintOf(order, now)}</span>
      </span>
      <span className="order-row__trail">
        <Price amount={order.price} currency={order.currency} size="sm" />
        <StatusPill status={order.status} size="sm" />
      </span>
      <ChevronRight className="order-row__chev" aria-hidden="true" />
    </motion.button>
  );
}
