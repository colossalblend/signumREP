// ЗАГОТОВКА кабинета продавца (/seller): метрики и переходы в разделы.

import { useNavigate } from "react-router-dom";
import { ClipboardList, KeyRound, MessageSquareCode, TrendingUp, Wallet } from "lucide-react";
import { api } from "../../api";
import { Glass, ListRow, PageHeader, Skeleton, StatCard, TonePill } from "../../components/ui";
import { useAsync } from "../../lib/useAsync";
import { countLabel, formatMoney } from "../../lib/format";
import "../features.css";

export default function SellerHomePage() {
  const navigate = useNavigate();
  const { data } = useAsync((signal) => api.seller.dashboard({ signal }), []);
  return (
    <div className="page has-tabbar">
      <PageHeader eyebrow="Продажи" title={data?.seller.display_name ?? "Кабинет"} subtitle={data ? `Комиссия площадки ${data.commission_percent}%` : " "} />
      {data ? (
        <div className="stat-grid">
          <StatCard wide label="Баланс" value={data.balance} format="money" icon={<Wallet />} caption={`Ещё в пути: ${formatMoney(data.pending_balance, data.currency)}`} spark={data.sales_7d} />
          <StatCard label="Продаж сегодня" value={data.sales_today} icon={<TrendingUp />} tone="lime" />
          <StatCard label="Ждут код" value={data.pending_2fa} icon={<MessageSquareCode />} tone="grapefruit" onClick={() => navigate("/seller/2fa")} />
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
          <ListRow lead={<span className="list-row__lead-icon"><KeyRound /></span>} title="Аккаунты Apple ID" subtitle={data ? `${countLabel(data.accounts_active, "свободен", "свободны", "свободно")} · ${data.accounts_busy} заняты` : " "} chevron onClick={() => navigate("/seller/accounts")} />
          <ListRow lead={<span className="list-row__lead-icon"><MessageSquareCode /></span>} title="Коды для покупателей" trail={data && data.pending_2fa > 0 ? <TonePill tone="danger" live>{data.pending_2fa}</TonePill> : undefined} chevron onClick={() => navigate("/seller/2fa")} />
          <ListRow lead={<span className="list-row__lead-icon"><ClipboardList /></span>} title="Продажи" subtitle={data ? countLabel(data.apps_selling, "приложение в продаже", "приложения в продаже", "приложений в продаже") : " "} chevron onClick={() => navigate("/seller/orders")} />
        </Glass>
      </section>
    </div>
  );
}
