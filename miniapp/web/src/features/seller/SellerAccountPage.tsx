// ЗАГОТОВКА: аккаунт продавца (/seller/accounts/:accountId) — покупки, «продавать», цена.

import { useParams } from "react-router-dom";
import { api, errorMessage } from "../../api";
import { AppIcon, EmptyState, Glass, GlassButton, ListRow, PageHeader, Price, SkeletonRow, TonePill, toast } from "../../components/ui";
import { ACCOUNT_STATUS } from "../../lib/labels";
import { useAsync } from "../../lib/useAsync";
import "../features.css";

export default function SellerAccountPage() {
  const { accountId = "" } = useParams();
  const accounts = useAsync((signal) => api.seller.accounts({ signal }), []);
  const apps = useAsync((signal) => api.seller.accountApps(accountId, { signal }), [accountId]);
  const account = accounts.data?.items.find((a) => a.id === accountId);

  const toggle = async (appStoreId: string, selling: boolean, price: number | null) => {
    try {
      const next = await api.seller.updateAccountApp(accountId, appStoreId, { selling, price: price ?? 149 });
      apps.setData((prev) => ({ items: (prev?.items ?? []).map((x) => (x.app_store_id === appStoreId ? next : x)) }));
      toast.success(selling ? "Выставлено на продажу" : "Снято с продажи");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <div className="page">
      <PageHeader
        eyebrow="Аккаунт"
        title={account?.apple_id_masked ?? "…"}
        subtitle={account?.error}
        actions={account && <TonePill tone={ACCOUNT_STATUS[account.status].tone}>{ACCOUNT_STATUS[account.status].label}</TonePill>}
      />
      {apps.loading && !apps.data ? (
        <Glass className="list-group card-pad" refract={false}><SkeletonRow /><SkeletonRow /></Glass>
      ) : apps.data?.items.length ? (
        <Glass className="list-group" radius="xl" refract={false}>
          {apps.data.items.map((p) => (
            <ListRow
              key={p.app_store_id}
              lead={<AppIcon app={{ title: p.title, color: "#6E2A5A", icon_url: p.icon_url }} size={44} />}
              title={p.title}
              subtitle={p.selling ? <>В продаже · {p.sales} продаж</> : "Не продаётся"}
              trail={
                <span className="row" style={{ gap: 8 }}>
                  {p.selling && p.price !== null && <Price amount={p.price} size="sm" />}
                  <GlassButton size="sm" variant={p.selling ? "ghost" : "glass"} onClick={() => toggle(p.app_store_id, !p.selling, p.price)}>
                    {p.selling ? "Снять" : "Продавать"}
                  </GlassButton>
                </span>
              }
            />
          ))}
        </Glass>
      ) : (
        <EmptyState art="key" title="Покупок не видно" text="Войдите в аккаунт и обновите список покупок." />
      )}
    </div>
  );
}
