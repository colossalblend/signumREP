// ЗАГОТОВКА: продажи продавца (/seller/orders).

import { api } from "../../api";
import { Glass, ListRow, Price, StatusPill } from "../../components/ui";
import { formatRelative } from "../../lib/format";
import { useAsync } from "../../lib/useAsync";
import { Placeholder } from "../shared/Placeholder";

export default function SellerOrdersPage() {
  const { data } = useAsync((signal) => api.seller.orders({ signal }), []);
  return (
    <Placeholder eyebrow="Продажи" title="История" art="orders" heading={data?.items.length ? "Фильтры и детали — скоро" : "Продаж пока нет"}>
      {data && data.items.length > 0 && (
        <Glass className="list-group" radius="xl" refract={false}>
          {data.items.slice(0, 8).map((o) => (
            <ListRow key={o.id} title={o.app_title} subtitle={`${o.buyer_label} · ${formatRelative(o.created_at)}`} trail={<span className="stack" style={{ alignItems: "flex-end", gap: 6 }}><Price amount={o.price} size="sm" /><StatusPill status={o.status} size="sm" /></span>} />
          ))}
        </Glass>
      )}
    </Placeholder>
  );
}
