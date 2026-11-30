// ЗАГОТОВКА экрана «Заказы» (/orders).

import { useNavigate } from "react-router-dom";
import { api } from "../../api";
import { AppIcon, EmptyState, Glass, GlassButton, ListRow, PageHeader, Price, SkeletonRow, StatusPill } from "../../components/ui";
import { formatRelative } from "../../lib/format";
import { useAsync } from "../../lib/useAsync";
import "../features.css";

export default function OrdersPage() {
  const navigate = useNavigate();
  const { data, loading } = useAsync((signal) => api.orders.list({ signal }), []);
  const items = data?.items ?? [];
  return (
    <div className="page has-tabbar">
      <PageHeader eyebrow="Покупки" title="Заказы" />
      {loading && !data ? (
        <Glass className="list-group card-pad" refract={false}>
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </Glass>
      ) : items.length ? (
        <Glass className="list-group" radius="xl" refract={false}>
          {items.map((o) => (
            <ListRow
              key={o.id}
              lead={<AppIcon app={o.app} size={48} />}
              title={o.app.title}
              subtitle={<>{o.seller.display_name} · {formatRelative(o.created_at)}</>}
              trail={
                <span className="stack" style={{ alignItems: "flex-end", gap: 6 }}>
                  <Price amount={o.price} currency={o.currency} size="sm" />
                  <StatusPill status={o.status} size="sm" />
                </span>
              }
              onClick={() => navigate(`/orders/${o.id}`)}
            />
          ))}
        </Glass>
      ) : (
        <EmptyState
          art="orders"
          title="Заказов пока нет"
          text="Купленные приложения появятся здесь."
          action={<GlassButton onClick={() => navigate("/", { replace: true })}>В Маркет</GlassButton>}
        />
      )}
    </div>
  );
}
