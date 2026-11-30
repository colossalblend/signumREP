// ЗАГОТОВКА админки (/admin): метрики и разделы.

import { useNavigate } from "react-router-dom";
import { AppWindow, BadgeCheck, ClipboardList, Coins, History, ShieldAlert, Users } from "lucide-react";
import { api } from "../../api";
import { Glass, ListRow, PageHeader, Skeleton, StatCard, TonePill } from "../../components/ui";
import { useAsync } from "../../lib/useAsync";
import "../features.css";

export default function AdminHomePage() {
  const navigate = useNavigate();
  const { data } = useAsync((signal) => api.admin.stats({ signal }), []);
  return (
    <div className="page has-tabbar">
      <PageHeader eyebrow="Администратор" title="Обзор" subtitle={data ? `${data.users} пользователей · ${data.sellers} продавцов` : " "} />
      {data ? (
        <div className="stat-grid">
          <StatCard wide label="Оборот" value={data.revenue} format="money" icon={<Coins />} spark={data.revenue_7d} caption="за всё время" />
          <StatCard label="Заказов сегодня" value={data.orders_today} icon={<ClipboardList />} tone="lime" caption={`всего ${data.orders_total}`} />
          <StatCard label="Споры" value={data.disputes_open} icon={<ShieldAlert />} tone="grapefruit" onClick={() => navigate("/admin/orders")} />
        </div>
      ) : (
        <div className="stat-grid">
          <Skeleton h={150} r="xl" style={{ gridColumn: "1 / -1" }} />
          <Skeleton h={118} r="xl" />
          <Skeleton h={118} r="xl" />
        </div>
      )}
      <section className="section">
        <Glass className="list-group" radius="xl" refract={false}>
          <ListRow lead={<span className="list-row__lead-icon"><BadgeCheck /></span>} title="Продавцы" trail={data && data.sellers_pending > 0 ? <TonePill tone="warning" live size="sm">{data.sellers_pending} ждут</TonePill> : undefined} chevron onClick={() => navigate("/admin/sellers")} />
          <ListRow lead={<span className="list-row__lead-icon"><ClipboardList /></span>} title="Заказы и споры" chevron onClick={() => navigate("/admin/orders")} />
          <ListRow lead={<span className="list-row__lead-icon"><AppWindow /></span>} title="Каталог" subtitle={data ? `${data.accounts} аккаунтов, ${data.accounts_busy} заняты` : " "} chevron onClick={() => navigate("/admin/apps")} />
          <ListRow lead={<span className="list-row__lead-icon"><Users /></span>} title="Пользователи" chevron onClick={() => navigate("/admin/users")} />
          <ListRow lead={<span className="list-row__lead-icon"><History /></span>} title="Журнал действий" chevron onClick={() => navigate("/admin/audit")} />
        </Glass>
      </section>
    </div>
  );
}
