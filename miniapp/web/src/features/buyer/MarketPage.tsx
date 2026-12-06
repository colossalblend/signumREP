// Каталог (/): витрина дня, лента продавцов, залипающая панель фильтров, список приложений.
// В lite-профиле (Android WebView, слабые устройства) лесенка и layout-анимации отключены:
// список из 30+ строк с пружинами — главный источник рывков при смене фильтра.

import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { ChevronRight, Flame, RefreshCw, Search, X } from "lucide-react";
import { api } from "../../api";
import type { CatalogSortId } from "../../api/client";
import type { CatalogApp, CatalogResponse, Category } from "../../api/types";
import { AppIcon, Chip, EmptyState, Glass, GlassButton, PageHeader, Price, SellerAvatar, Skeleton, SkeletonRow } from "../../components/ui";
import { categoryLabel } from "../../lib/labels";
import { countLabel, formatNumber } from "../../lib/format";
import { useAsync } from "../../lib/useAsync";
import { haptic } from "../../lib/telegram";
import { springs } from "../../lib/motion";
import { useRenderProfile } from "../../lib/useRenderProfile";
import { Rating } from "../shared/Rating";
import { SellerStrip } from "./components/SellerStrip";
import { SortMenu } from "./components/SortMenu";
import { useDebounced } from "./lib";
import "./buyer.css";
import "./market.css";

// Фильтры переживают переход в приложение и обратно (на время жизни вкладки).
const saved: { query: string; category: Category | "all"; seller?: string; sort: CatalogSortId } = { query: "", category: "all", sort: "popular" };

export default function MarketPage() {
  const navigate = useNavigate();
  const [query, setQuery] = useState(saved.query);
  const [category, setCategory] = useState<Category | "all">(saved.category);
  const [seller, setSeller] = useState<string | undefined>(saved.seller);
  const [sort, setSort] = useState<CatalogSortId>(saved.sort);
  const q = useDebounced(query.trim(), 260);
  const inputRef = useRef<HTMLInputElement>(null);
  const profile = useRenderProfile();

  useEffect(() => {
    Object.assign(saved, { query, category, seller, sort });
  }, [query, category, seller, sort]);

  const { data, loading, error, reload } = useAsync((signal) => api.catalog.list({ query: q, category, seller, sort }, { signal }), [q, category, seller, sort]);

  // Лента продавцов и категории не должны мигать при смене фильтра: держим последние.
  const lastFull = useRef<CatalogResponse | undefined>(undefined);
  if (data) lastFull.current = data;
  const view = data ?? lastFull.current;
  const sellers = view?.sellers ?? [];
  const activeSeller = useMemo(() => sellers.find((s) => s.id === seller), [sellers, seller]);
  const filtered = !!(q || category !== "all" || seller);

  // Витрина имеет смысл только на полном списке: под фильтром человек уже знает,
  // что ищет, и крупная карточка сверху только отодвигает результаты вниз.
  const featured = useMemo(() => {
    if (filtered || !view || view.items.length < 4) return undefined;
    return view.items.reduce((best, app) => (app.total_sales > best.total_sales ? app : best), view.items[0]);
  }, [filtered, view]);
  const rows = useMemo(() => (featured ? view!.items.filter((a) => a.id !== featured.id) : view?.items ?? []), [featured, view]);

  const resetAll = () => {
    haptic.tap();
    setQuery("");
    setCategory("all");
    setSeller(undefined);
  };

  return (
    <div className="page has-tabbar market">
      <PageHeader eyebrow="Signum Market" title="Маркет" subtitle="Приложения, которых нет в App Store вашей страны" />

      {/* Витрина дня */}
      {featured && (
        <section className="market-featured" aria-label="Выбор недели">
          <FeaturedCard app={featured} lite={profile.lite} onOpen={() => navigate(`/app/${featured.id}`)} />
        </section>
      )}

      {/* Поиск, сортировка и категории — одной залипающей панелью */}
      <div className="market-filters">
        <div className="market-controls">
          <Glass className="search" intensity="soft" radius="pill" refract={false}>
            <Search aria-hidden="true" />
            <input
              ref={inputRef}
              type="search"
              inputMode="search"
              enterKeyHint="search"
              placeholder="Найти приложение"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && inputRef.current?.blur()}
              aria-label="Поиск приложения"
            />
            <AnimatePresence>
              {query && (
                <motion.button
                  type="button"
                  className="search__clear"
                  aria-label="Очистить поиск"
                  initial={{ scale: 0, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0, opacity: 0 }}
                  transition={springs.snappy}
                  onClick={() => {
                    haptic.tap();
                    setQuery("");
                    inputRef.current?.focus();
                  }}
                >
                  <X />
                </motion.button>
              )}
            </AnimatePresence>
          </Glass>
          <SortMenu value={sort} onChange={setSort} />
        </div>

        <div className="h-scroll market-cats" role="group" aria-label="Категории">
          {(view?.categories ?? [{ id: "all" as const, label: "Все", count: 0 }]).map((c) => (
            <Chip key={c.id} selected={category === c.id} count={c.count || undefined} onClick={() => setCategory(c.id)}>
              {c.id === "all" ? "Все" : categoryLabel(c.id)}
            </Chip>
          ))}
        </div>
      </div>

      {/* Продавцы */}
      {sellers.length > 0 ? (
        <section className="market-sellers" aria-labelledby="sellers-h">
          <div className="section-title">
            <h2 id="sellers-h" className="t-h3">
              Продавцы
            </h2>
            <span className="t-xs t-faint">{countLabel(sellers.length, "продавец", "продавца", "продавцов")}</span>
          </div>
          <SellerStrip sellers={sellers} active={seller} onPick={setSeller} />
        </section>
      ) : loading && !view ? (
        <section className="market-sellers" aria-hidden="true">
          <Skeleton w={110} h={18} />
          <div className="seller-strip seller-strip--skeleton">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} w={148} h={132} r="lg" />
            ))}
          </div>
        </section>
      ) : null}

      {/* Активный продавец */}
      <AnimatePresence initial={false}>
        {activeSeller && (
          <motion.div className="filter-chip-row" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={springs.gentle}>
            <motion.button
              type="button"
              className="filter-chip"
              onClick={() => {
                haptic.tap();
                setSeller(undefined);
              }}
              whileTap={{ scale: 0.95 }}
              aria-label={`Убрать фильтр по продавцу ${activeSeller.display_name}`}
            >
              <SellerAvatar name={activeSeller.display_name} size={22} />
              <span>
                Только <strong>{activeSeller.display_name}</strong>
              </span>
              <span className="filter-chip__x">
                <X aria-hidden="true" />
              </span>
            </motion.button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Приложения */}
      <section className="market-apps" aria-label="Приложения" aria-busy={loading}>
        {error && !data ? (
          <EmptyState
            art="error"
            title="Не получилось загрузить каталог"
            text="Проверьте интернет и попробуйте ещё раз."
            action={
              <GlassButton variant="glass" icon={<RefreshCw />} onClick={() => reload()}>
                Повторить
              </GlassButton>
            }
          />
        ) : !view ? (
          <Glass className="list-group card-pad" radius="xl" refract={false}>
            {Array.from({ length: 6 }, (_, i) => (
              <SkeletonRow key={i} />
            ))}
          </Glass>
        ) : view.items.length > 0 ? (
          <>
            <div className="market-count t-xs t-faint" aria-live="polite">
              {countLabel(view.items.length, "приложение", "приложения", "приложений")}
              {loading && <span className="market-count__dot" aria-hidden="true" />}
            </div>
            {/* LayoutGroup и layout-анимации — только на полном профиле: пересчёт позиций
                всего списка на каждый кадр — самая дорогая часть смены фильтра. */}
            <LayoutGroup>
              <Glass className={`list-group app-list ${loading ? "is-refreshing" : ""}`} radius="xl" refract={false}>
                <AnimatePresence mode="popLayout" initial={!profile.lite}>
                  {rows.map((app, i) => (
                    <AppRow key={app.id} app={app} delay={profile.stagger(i)} lite={profile.lite} onOpen={() => navigate(`/app/${app.id}`)} />
                  ))}
                </AnimatePresence>
              </Glass>
            </LayoutGroup>
          </>
        ) : (
          <EmptyState
            art="search"
            title={q ? "Ничего не нашли" : "Здесь пока пусто"}
            text={filtered ? "Попробуйте другое название или уберите фильтры." : "Все аккаунты сейчас заняты — загляните позже."}
            action={
              filtered && (
                <GlassButton variant="glass" onClick={resetAll}>
                  Сбросить фильтры
                </GlassButton>
              )
            }
          />
        )}
      </section>
    </div>
  );
}

/** Крупная карточка самого продаваемого приложения. */
function FeaturedCard({ app, lite, onOpen }: { app: CatalogApp; lite: boolean; onOpen: () => void }) {
  return (
    <Glass
      as="button"
      type="button"
      className="featured"
      radius="xl"
      intensity={lite ? "regular" : "strong"}
      tint="tangerine"
      refract={false}
      interactive
      onClick={() => {
        haptic.tap();
        onOpen();
      }}
      style={{ "--featured-color": app.color } as React.CSSProperties}
    >
      <span className="featured__badge">
        <Flame aria-hidden="true" />
        Выбор недели
      </span>
      <span className="featured__body">
        <AppIcon app={app} size={72} />
        <span className="featured__text">
          <span className="featured__title t-clamp-1">{app.title}</span>
          <span className="featured__dev t-clamp-1">{app.developer}</span>
          <span className="featured__meta">
            {app.best_rating !== null && <Rating value={app.best_rating} />}
            <span>{countLabel(app.offers_count, "продавец", "продавца", "продавцов")}</span>
          </span>
        </span>
      </span>
      <span className="featured__foot">
        <span className="featured__sales t-xs">{formatNumber(app.total_sales)} покупок</span>
        {app.min_price !== null && (
          <span className="featured__price">
            <Price amount={app.min_price} prefix={app.offers_count > 1 ? "от" : undefined} size="lg" />
          </span>
        )}
      </span>
    </Glass>
  );
}

function AppRow({ app, delay, lite, onOpen }: { app: CatalogApp; delay: number; lite: boolean; onOpen: () => void }) {
  return (
    <motion.button
      layout={lite ? false : "position"}
      type="button"
      className="app-row"
      initial={lite ? false : { opacity: 0, y: 14 }}
      animate={lite ? undefined : { opacity: 1, y: 0, transition: { ...springs.gentle, delay } }}
      exit={lite ? undefined : { opacity: 0, scale: 0.97, transition: { duration: 0.14 } }}
      transition={springs.layout}
      whileTap={{ scale: 0.98 }}
      onClick={() => {
        haptic.tap();
        onOpen();
      }}
    >
      <AppIcon app={app} size={54} layoutId={lite ? undefined : `app-icon-${app.id}`} />
      <span className="app-row__body">
        <span className="app-row__title t-clamp-1">{app.title}</span>
        <span className="app-row__dev t-clamp-1">{app.developer}</span>
        <span className="app-row__meta">
          {app.best_rating !== null && <Rating value={app.best_rating} />}
          <span className="app-row__sep" />
          <span>{categoryLabel(app.category)}</span>
          <span className="app-row__sep" />
          <span>{countLabel(app.offers_count, "продавец", "продавца", "продавцов")}</span>
        </span>
      </span>
      <span className="app-row__trail">
        {app.min_price !== null && (
          <span className="app-row__price">
            <Price amount={app.min_price} prefix={app.offers_count > 1 ? "от" : undefined} size="sm" />
          </span>
        )}
        <ChevronRight aria-hidden="true" />
      </span>
    </motion.button>
  );
}
