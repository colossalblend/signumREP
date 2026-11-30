// ЗАГОТОВКА экрана «Маркет» (/) — заменяется агентом экранов покупателя.
// Показывает: поиск, ленту продавцов, категории и список приложений из api.catalog.list().

import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Search } from "lucide-react";
import { api } from "../../api";
import type { Category } from "../../api/types";
import { AppIcon, Chip, EmptyState, Glass, ListRow, PageHeader, Price, SellerAvatar, SkeletonRow, Stagger, StaggerItem } from "../../components/ui";
import { categoryLabel } from "../../lib/labels";
import { countLabel } from "../../lib/format";
import { useAsync } from "../../lib/useAsync";
import { haptic } from "../../lib/telegram";
import { Rating } from "../shared/Rating";
import "../features.css";

export default function MarketPage() {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<Category | "all">("all");
  const [seller, setSeller] = useState<string | undefined>();
  const { data, loading } = useAsync((signal) => api.catalog.list({ query, category, seller }, { signal }), [query, category, seller]);

  return (
    <div className="page has-tabbar">
      <PageHeader eyebrow="Signum Market" title="Маркет" subtitle="Приложения из App Store, которых нет в вашем регионе">
        <Glass className="search" intensity="soft" radius="pill">
          <Search aria-hidden="true" />
          <input type="search" inputMode="search" placeholder="Название приложения" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Поиск" />
        </Glass>
      </PageHeader>

      {data && data.sellers.length > 0 && (
        <section className="section" style={{ marginTop: 4 }}>
          <div className="section-title">
            <h2 className="t-h3">Продавцы</h2>
          </div>
          <div className="h-scroll seller-strip">
            {data.sellers.map((s) => (
              <Glass
                key={s.id}
                as="button"
                type="button"
                interactive
                refract={false}
                className={`seller-chip ${seller === s.id ? "is-active" : ""}`}
                onClick={() => {
                  haptic.select();
                  setSeller(seller === s.id ? undefined : s.id);
                }}
              >
                <SellerAvatar name={s.display_name} size={36} verified={s.verified} />
                <span className="seller-chip__name">{s.display_name}</span>
                <span className="seller-chip__meta">
                  <Rating value={s.rating} /> · {countLabel(s.apps, "прил.", "прил.", "прил.")}
                </span>
              </Glass>
            ))}
          </div>
        </section>
      )}

      <div className="h-scroll" style={{ marginTop: 18 }}>
        {(data?.categories ?? [{ id: "all" as const, label: "Все", count: 0 }]).map((c) => (
          <Chip key={c.id} selected={category === c.id} count={c.count || undefined} onClick={() => setCategory(c.id)}>
            {c.id === "all" ? "Все" : categoryLabel(c.id)}
          </Chip>
        ))}
      </div>

      <section className="section" style={{ marginTop: 16 }}>
        {loading && !data ? (
          <Glass className="list-group card-pad" refract={false}>
            {Array.from({ length: 5 }, (_, i) => (
              <SkeletonRow key={i} />
            ))}
          </Glass>
        ) : data && data.items.length > 0 ? (
          <Glass className="list-group" refract={false} radius="xl">
            <Stagger>
              {data.items.map((app) => (
                <StaggerItem key={app.id}>
                  <ListRow
                    lead={<AppIcon app={app} size={52} layoutId={`app-icon-${app.id}`} />}
                    title={app.title}
                    subtitle={`${app.developer} · ${categoryLabel(app.category)}`}
                    trail={app.min_price !== null && <Price amount={app.min_price} prefix={app.offers_count > 1 ? "от" : undefined} />}
                    onClick={() => navigate(`/app/${app.id}`)}
                  />
                </StaggerItem>
              ))}
            </Stagger>
          </Glass>
        ) : (
          <EmptyState art="search" title="Ничего не нашли" text="Попробуйте другое название или уберите фильтры." />
        )}
      </section>
    </div>
  );
}
