// ЗАГОТОВКА экрана приложения (/app/:appId): описание и выбор продавца → CheckoutSheet.

import { useState } from "react";
import { useParams } from "react-router-dom";
import { api } from "../../api";
import type { Offer } from "../../api/types";
import { AppIcon, EmptyState, Glass, ListRow, PageHeader, Price, SellerAvatar, SkeletonRow } from "../../components/ui";
import { categoryLabel, storefrontLabel } from "../../lib/labels";
import { countLabel } from "../../lib/format";
import { useAsync } from "../../lib/useAsync";
import { Rating } from "../shared/Rating";
import CheckoutSheet from "./CheckoutSheet";
import "../features.css";

export default function AppPage() {
  const { appId = "" } = useParams();
  const { data: app, error, loading } = useAsync((signal) => api.catalog.app(appId, { signal }), [appId]);
  const [offer, setOffer] = useState<Offer | null>(null);

  if (error) return <div className="page"><PageHeader title="Приложение" /><EmptyState art="search" title="Приложение не найдено" text="Возможно, его убрали из каталога." /></div>;

  return (
    <div className="page">
      <PageHeader
        lead={app && <AppIcon app={app} size={72} layoutId={`app-icon-${app.id}`} />}
        eyebrow={app ? categoryLabel(app.category) : " "}
        title={app?.title ?? "…"}
        compactTitle={app?.title}
        subtitle={app ? `${app.developer} · iOS ${app.min_ios}+` : undefined}
      />
      {app && <p className="t-body t-muted" style={{ margin: "0 4px 8px" }}>{app.description}</p>}

      <section className="section">
        <div className="section-title">
          <h2 className="t-h3">Выберите продавца</h2>
          {app && <span className="t-xs t-faint">{countLabel(app.offers.length, "предложение", "предложения", "предложений")}</span>}
        </div>
        {loading && !app ? (
          <Glass className="list-group card-pad" refract={false}><SkeletonRow icon={40} /><SkeletonRow icon={40} /></Glass>
        ) : app && app.offers.length > 0 ? (
          <Glass className="list-group" radius="xl" refract={false}>
            {app.offers.map((o) => (
              <ListRow
                key={o.id}
                lead={<SellerAvatar name={o.seller.display_name} size={42} verified={o.seller.verified} />}
                title={o.seller.display_name}
                subtitle={<><Rating value={o.seller.rating} /> · {countLabel(o.seller.sales, "продажа", "продажи", "продаж")} · {storefrontLabel(o.storefront)}</>}
                trail={<Price amount={o.price} />}
                onClick={() => setOffer(o)}
              />
            ))}
          </Glass>
        ) : (
          <EmptyState compact art="seller" title="Сейчас все аккаунты заняты" text="Загляните чуть позже — продавцы освобождаются после заказов." />
        )}
      </section>
      <CheckoutSheet open={!!offer} onClose={() => setOffer(null)} app={app ?? null} offer={offer} />
    </div>
  );
}
