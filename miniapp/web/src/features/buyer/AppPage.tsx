// Экран приложения (/app/:appId): иконка прилетает из каталога (layoutId), описание,
// выбор продавца (сортировка по цене / рейтингу / продажам) → CheckoutSheet.

import { useCallback, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { AnimatePresence, LayoutGroup, m as motion } from "motion/react";
import { KeyRound, RefreshCw, Smartphone, Store } from "lucide-react";
import { api } from "../../api";
import type { Offer } from "../../api/types";
import { AppIcon, EmptyState, GlassButton, PageHeader, Price, SegmentedControl, Skeleton, SkeletonText } from "../../components/ui";
import { categoryLabel } from "../../lib/labels";
import { countLabel } from "../../lib/format";
import { useAsync } from "../../lib/useAsync";
import { useRenderProfile } from "../../lib/useRenderProfile";
import { springs } from "../../lib/motion";
import CheckoutSheet from "./CheckoutSheet";
import { OfferRow } from "./components/OfferRow";
import { getAppPreview } from "./lib";
import "./buyer.css";

type OfferSort = "price" | "rating" | "sales";

const SORTERS: Record<OfferSort, (a: Offer, b: Offer) => number> = {
  price: (a, b) => a.price - b.price || b.seller.rating - a.seller.rating,
  rating: (a, b) => b.seller.rating - a.seller.rating || a.price - b.price,
  sales: (a, b) => b.seller.sales - a.seller.sales || a.price - b.price,
};

export default function AppPage() {
  const { appId = "" } = useParams();
  const { data: app, error, loading, reload } = useAsync((signal) => api.catalog.app(appId, { signal }), [appId]);
  // Шапка рисуется сразу из карточки каталога, пока грузятся предложения.
  const head = app ?? getAppPreview(appId);
  const profile = useRenderProfile();
  const [offer, setOffer] = useState<Offer | null>(null);
  const [sort, setSort] = useState<OfferSort>("price");

  const offers = useMemo(() => (app ? [...app.offers].sort(SORTERS[sort]) : []), [app, sort]);
  const cheapestId = useMemo(() => (app && app.offers.length > 1 ? app.offers.reduce((a, b) => (b.price < a.price ? b : a)).id : null), [app]);
  const closeCheckout = useCallback(() => setOffer(null), []);
  const refresh = useCallback(() => void reload(true), [reload]);

  if (error && !app) {
    const notFound = "status" in error && (error as { status: number }).status === 404;
    return (
      <div className="page">
        <PageHeader title="Приложение" />
        <EmptyState
          art={notFound ? "search" : "error"}
          title={notFound ? "Приложение не найдено" : "Не получилось загрузить"}
          text={notFound ? "Возможно, его убрали из каталога." : "Проверьте интернет и попробуйте ещё раз."}
          action={!notFound && <GlassButton variant="glass" icon={<RefreshCw />} onClick={() => reload()}>Повторить</GlassButton>}
        />
      </div>
    );
  }

  return (
    <div className="page app-page">
      <PageHeader
        lead={head ? <AppIcon app={head} size={76} layoutId={profile.lite ? undefined : `app-icon-${head.id}`} /> : <Skeleton w={76} h={76} r="squircle" />}
        eyebrow={head ? categoryLabel(head.category) : " "}
        title={head?.title ?? <Skeleton w={180} h={30} r="sm" />}
        compactTitle={head?.title}
        subtitle={head?.developer}
      />

      {app ? (
        <motion.div className="app-facts" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...springs.gentle, delay: 0.08 }}>
          <span className="fact">
            <span className="fact__k">Цена</span>
            <span className="fact__v">{app.min_price !== null ? <Price amount={app.min_price} prefix={app.offers.length > 1 ? "от" : undefined} size="sm" /> : "—"}</span>
          </span>
          <span className="fact">
            <span className="fact__k">Продавцов</span>
            <span className="fact__v t-num">{app.offers.length}</span>
          </span>
          <span className="fact">
            <span className="fact__k">iPhone</span>
            <span className="fact__v">iOS {app.min_ios}+</span>
          </span>
        </motion.div>
      ) : (
        <Skeleton h={62} r="lg" />
      )}

      {app ? (
        app.description && (
          <motion.p className="app-desc" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...springs.gentle, delay: 0.14 }}>
            {app.description}
          </motion.p>
        )
      ) : (
        <div style={{ marginTop: 16 }}>
          <SkeletonText lines={2} />
        </div>
      )}

      <section className="section" aria-labelledby="sellers-title">
        <div className="section-title">
          <h2 id="sellers-title" className="t-h3">
            Выберите продавца
          </h2>
          {app && app.offers.length > 0 && <span className="t-xs t-faint">{countLabel(app.offers.length, "предложение", "предложения", "предложений")}</span>}
        </div>

        {app && app.offers.length > 1 && (
          <div className="offer-sort">
            <SegmentedControl<OfferSort>
              size="sm"
              label="Сортировка продавцов"
              value={sort}
              onChange={setSort}
              options={[
                { value: "price", label: "Цена" },
                { value: "rating", label: "Рейтинг" },
                { value: "sales", label: "Продажи" },
              ]}
            />
          </div>
        )}

        {loading && !app ? (
          <div className="offer-list">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} h={76} r="lg" />
            ))}
          </div>
        ) : app && offers.length > 0 ? (
          <LayoutGroup>
            <div className="offer-list">
              <AnimatePresence mode="popLayout" initial={true}>
                {offers.map((o, i) => (
                  <OfferRow key={o.id} offer={o} index={i} cheapest={o.id === cheapestId} onPick={setOffer} />
                ))}
              </AnimatePresence>
            </div>
          </LayoutGroup>
        ) : app ? (
          <EmptyState compact art="seller" title="Все аккаунты сейчас заняты — загляните позже" text="Аккаунт освобождается, как только закончится чужой заказ." action={<GlassButton variant="glass" icon={<RefreshCw />} onClick={refresh}>Проверить ещё раз</GlassButton>} />
        ) : null}
      </section>

      {app && app.offers.length > 0 && (
        <motion.ol className="how" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.3 }} aria-label="Как это работает">
          <li>
            <span className="how__icon"><Store aria-hidden="true" /></span>
            <span>Выбираете продавца и платите</span>
          </li>
          <li>
            <span className="how__icon"><KeyRound aria-hidden="true" /></span>
            <span>Входите в App Store с его данными</span>
          </li>
          <li>
            <span className="how__icon"><Smartphone aria-hidden="true" /></span>
            <span>Ставите приложение и выходите</span>
          </li>
        </motion.ol>
      )}

      <CheckoutSheet open={!!offer} onClose={closeCheckout} app={app ?? null} offer={offer} onOrderCreated={refresh} />
    </div>
  );
}
