// Аккаунт Apple ID (/seller/accounts/:accountId): статус, действия и покупки
// с переключателем «Продаю» и ценой (сохранение само, с откатом при ошибке).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { AnimatePresence, m as motion } from "motion/react";
import { EyeOff, KeyRound, Power, RefreshCw, Sparkles, Trash2, TriangleAlert } from "lucide-react";
import { api, errorMessage, type AccountApp, type AppleAccount } from "../../api";
import { AppIcon, EmptyState, Glass, GlassButton, PageHeader, SegmentedControl, Skeleton, SkeletonRow, toast, useCurrency } from "../../components/ui";
import { useAsync } from "../../lib/useAsync";
import { countLabel, formatMoney, formatRelative, plural } from "../../lib/format";
import { springs } from "../../lib/motion";
import { haptic } from "../../lib/telegram";
import { AccountLoginSheet, type LoginMode } from "./components/AccountLoginSheet";
import { AccountStatusPill } from "./components/AccountStatus";
import { ConfirmSheet } from "./components/ConfirmSheet";
import { ErrorBlock } from "./components/ErrorBlock";
import { SearchField } from "./components/SearchField";
import { StorefrontBadge } from "./components/StorefrontBadge";
import { Toggle } from "./components/Toggle";
import { PriceStepper } from "./components/PriceStepper";
import { useAction } from "./components/useAction";
import { colorFor } from "./components/colors";
import "./components/seller.css";

type Filter = "all" | "selling";

export default function SellerAccountPage() {
  const { accountId = "" } = useParams();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const isNew = params.get("new") === "1";
  const acc = useAsync(async (signal) => (await api.seller.accounts({ signal })).items.find((a) => a.id === accountId) ?? null, [accountId]);
  const apps = useAsync((signal) => api.seller.accountApps(accountId, { signal }), [accountId]);
  const { busy, run } = useAction();
  const [sheet, setSheet] = useState<LoginMode | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");

  const account = acc.data ?? undefined;
  const isBusy = account?.status === "busy";
  const closeSheet = useCallback(() => setSheet(null), []);
  const closeDelete = useCallback(() => setConfirmDelete(false), []);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const setAccount = useCallback((a: AppleAccount) => acc.setData(a), []);

  const list = apps.data?.items ?? [];
  const sellingCount = list.filter((x) => x.selling).length;
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return list.filter((x) => (filter === "all" || x.selling) && (!q || x.title.toLowerCase().includes(q) || x.developer.toLowerCase().includes(q)));
  }, [list, query, filter]);
  const suggest = useMemo(() => {
    const prices = list.filter((x) => x.selling && x.price).map((x) => x.price!).sort((a, b) => a - b);
    return prices.length ? prices[Math.floor(prices.length / 2)] : 149;
  }, [list]);

  const onSaved = useCallback((next: AccountApp) => {
    apps.setData((prev) => ({ items: (prev?.items ?? []).map((x) => (x.app_store_id === next.app_store_id ? next : x)) }));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Счётчик «в продаже» в карточке аккаунта следует за списком.
  useEffect(() => {
    if (apps.data && account && account.apps_selling !== sellingCount) acc.setData({ ...account, apps_selling: sellingCount, apps_total: list.length });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sellingCount, list.length]);

  const sync = async () => {
    const a = await run("sync", () => api.seller.syncAccount(accountId), (r) => `Покупки обновлены: ${r.apps_total}`);
    if (a) {
      setAccount(a);
      void apps.reload(true);
    }
  };

  const toggleEnabled = async () => {
    if (!account) return;
    const enable = account.status === "disabled";
    const a = await run("enable", () => api.seller.setAccountEnabled(accountId, enable), enable ? "Аккаунт включён" : "Аккаунт выключен — его приложения скрыты");
    if (a) setAccount(a);
  };

  const remove = async () => {
    const ok = await run("delete", () => api.seller.deleteAccount(accountId), "Аккаунт удалён");
    if (ok) navigate("/seller/accounts", { replace: true });
    return !!ok;
  };

  if (acc.error && !acc.data) {
    return (
      <div className="page">
        <PageHeader eyebrow="Аккаунт" title="Аккаунт" />
        <ErrorBlock error={acc.error} onRetry={() => void acc.reload()} />
      </div>
    );
  }
  if (acc.data === null) {
    return (
      <div className="page">
        <PageHeader eyebrow="Аккаунт" title="Не найден" />
        <EmptyState art="search" title="Такого аккаунта нет" text="Возможно, его удалили." action={<GlassButton onClick={() => navigate("/seller/accounts", { replace: true })}>К аккаунтам</GlassButton>} />
      </div>
    );
  }

  return (
    <div className="page">
      <PageHeader
        eyebrow="Аккаунт Apple ID"
        title={<span className="sp-acc-title">{account?.apple_id_masked ?? " "}</span>}
        compactTitle={account?.apple_id_masked}
        subtitle={account ? <span className="sp-acc-sub"><StorefrontBadge code={account.storefront} full />{account.name ? <span>{account.name}</span> : null}</span> : " "}
      />

      {!account ? (
        <Skeleton h={220} r="xl" />
      ) : (
        <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={springs.gentle}>
          <Glass className="sp-acc-card" radius="xl" refract={false} tint={isBusy ? "tangerine" : "neutral"}>
            <div className="sp-acc-card__row">
              <AccountStatusPill account={account} size="md" />
              <span className="sp-acc-card__sync">{account.last_sync_at ? `обновлено ${formatRelative(account.last_sync_at)}` : "покупки не загружены"}</span>
            </div>
            <div className="sp-acc-card__stats">
              <div>
                <b className="t-num">{account.apps_selling}</b>
                <span>в продаже</span>
              </div>
              <div>
                <b className="t-num">{account.apps_total}</b>
                <span>{plural(account.apps_total, "покупка", "покупки", "покупок")}</span>
              </div>
              <div>
                <b className="t-num">{account.sales}</b>
                <span>{plural(account.sales, "продажа", "продажи", "продаж")}</span>
              </div>
            </div>
            {isBusy && (
              <p className="sp-banner sp-banner--busy">
                <EyeOff /> Скрыт из каталога, пока идёт заказ. Менять пароль, выключать и удалять можно после него.
              </p>
            )}
            {account.status === "needs_code" && (
              <button type="button" className="sp-banner sp-banner--warn" onClick={() => setSheet("code")}>
                <KeyRound /> Нужен код подтверждения, чтобы закончить вход. Ввести код
              </button>
            )}
            {account.status === "login_failed" && (
              <button type="button" className="sp-banner sp-banner--danger" onClick={() => setSheet("password")}>
                <TriangleAlert /> {account.error ?? "Apple не пустила в аккаунт. Введите пароль заново"}
              </button>
            )}
            {account.status === "disabled" && (
              <p className="sp-banner">
                <Power /> Аккаунт выключен: его приложения не видны покупателям.
              </p>
            )}
            <div className="sp-actions">
              <ActionTile icon={<RefreshCw />} label="Обновить покупки" loading={busy === "sync"} disabled={!!busy && busy !== "sync"} onClick={sync} />
              <ActionTile icon={<KeyRound />} label="Сменить пароль" disabled={isBusy || !!busy} onClick={() => setSheet("password")} />
              <ActionTile
                icon={<Power />}
                label={account.status === "disabled" ? "Включить" : "Выключить"}
                loading={busy === "enable"}
                disabled={isBusy || (!!busy && busy !== "enable") || account.status === "needs_code" || account.status === "login_failed"}
                onClick={toggleEnabled}
              />
              <ActionTile icon={<Trash2 />} label="Удалить" tone="danger" disabled={isBusy || !!busy} onClick={() => setConfirmDelete(true)} />
            </div>
            <AnimatePresence>
              {busy === "sync" && (
                <motion.p className="sp-actions__note" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
                  Обновляем покупки — это может занять пару минут
                </motion.p>
              )}
            </AnimatePresence>
          </Glass>
        </motion.div>
      )}

      <section className="section">
        <div className="sp-section-head">
          <h2 className="section-title">Покупки аккаунта</h2>
          {apps.data && <span className="sp-section-count t-num">{list.length}</span>}
        </div>
        <AnimatePresence>
          {isNew && list.length > 0 && sellingCount === 0 && (
            <motion.p className="sp-banner sp-banner--accent sp-banner--solo" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }}>
              <Sparkles /> Включите «Продаю» у приложений, которые хотите продавать, и поставьте цену.
            </motion.p>
          )}
        </AnimatePresence>
        {apps.error && !apps.data ? (
          <ErrorBlock error={apps.error} onRetry={() => void apps.reload()} compact />
        ) : !apps.data ? (
          <Glass className="list-group" radius="xl" refract={false}>
            {[0, 1, 2, 3].map((i) => (
              <SkeletonRow key={i} icon={48} />
            ))}
          </Glass>
        ) : list.length === 0 ? (
          <EmptyState
            art="search"
            compact
            title="Покупок пока нет"
            text="Если на этом Apple ID есть покупки, обновите список."
            action={
              <GlassButton icon={<RefreshCw />} loading={busy === "sync"} onClick={sync}>
                Обновить покупки
              </GlassButton>
            }
          />
        ) : (
          <>
            <div className="sp-tools">
              <SearchField value={query} onChange={setQuery} placeholder="Найти приложение" />
              <SegmentedControl<Filter>
                label="Показать"
                value={filter}
                onChange={setFilter}
                options={[
                  { value: "all", label: "Все", badge: list.length },
                  { value: "selling", label: "В продаже", badge: sellingCount },
                ]}
              />
            </div>
            {shown.length === 0 ? (
              <EmptyState art="search" compact title={filter === "selling" && !query ? "Ничего не продаётся" : "Ничего не нашлось"} text={filter === "selling" && !query ? "Включите «Продаю» у нужных приложений." : "Попробуйте другое название."} />
            ) : (
              <motion.div layout className="sp-apps">
                <AnimatePresence initial={false}>
                  {shown.map((app, i) => (
                    <AppRow key={app.app_store_id} app={app} index={i} accountId={accountId} suggest={suggest} onSaved={onSaved} />
                  ))}
                </AnimatePresence>
              </motion.div>
            )}
          </>
        )}
      </section>

      {account && (
        <AccountLoginSheet open={!!sheet} mode={sheet ?? "code"} account={account} onClose={closeSheet} onAccount={setAccount} onFinish={() => void apps.reload(true)} />
      )}
      <ConfirmSheet
        open={confirmDelete}
        onClose={closeDelete}
        title="Удалить аккаунт?"
        text={
          <>
            {account?.apple_id_masked} пропадёт из кабинета, а его {countLabel(account?.apps_selling ?? 0, "приложение", "приложения", "приложений")} — из каталога. Добавить его снова можно в любой момент.
          </>
        }
        confirmLabel="Удалить"
        onConfirm={remove}
      />
    </div>
  );
}

function ActionTile({ icon, label, onClick, disabled, loading, tone }: { icon: React.ReactNode; label: string; onClick: () => void; disabled?: boolean; loading?: boolean; tone?: "danger" }) {
  return (
    <motion.button
      type="button"
      className={`sp-tile ${tone === "danger" ? "sp-tile--danger" : ""} ${loading ? "is-loading" : ""}`}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      whileTap={{ scale: 0.94 }}
      transition={springs.press}
      onClick={() => {
        haptic.tap();
        onClick();
      }}
    >
      <span className="sp-tile__icon">{icon}</span>
      <span className="sp-tile__label">{label}</span>
    </motion.button>
  );
}

// ───────────── Строка покупки ─────────────

type SaveState = "idle" | "saving" | "saved";

function AppRow({ app, index, accountId, suggest, onSaved }: { app: AccountApp; index: number; accountId: string; suggest: number; onSaved: (a: AccountApp) => void }) {
  const currency = useCurrency();
  const [selling, setSelling] = useState(app.selling);
  const [price, setPrice] = useState<number | null>(app.price);
  const [state, setState] = useState<SaveState>("idle");
  const confirmed = useRef({ selling: app.selling, price: app.price });
  const seq = useRef(0);

  // Обновление снаружи (перезагрузка списка) — если не редактируем.
  useEffect(() => {
    if (state === "saving") return;
    confirmed.current = { selling: app.selling, price: app.price };
    setSelling(app.selling);
    setPrice(app.price);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.selling, app.price]);

  const priceError = selling && (price === null || price < 1 || price > 100_000) ? "От 1 до 100 000" : undefined;

  const save = async (nextSelling: boolean, nextPrice: number | null, kind: "toggle" | "price") => {
    if (nextSelling && (nextPrice === null || nextPrice < 1 || nextPrice > 100_000)) return;
    const my = ++seq.current;
    setState("saving");
    try {
      const res = await api.seller.updateAccountApp(accountId, app.app_store_id, nextSelling ? { selling: true, price: nextPrice! } : { selling: false });
      if (my !== seq.current) return;
      confirmed.current = { selling: res.selling, price: res.price };
      setState("saved");
      onSaved(res);
      haptic.success();
      if (kind === "toggle") toast.success(res.selling ? `${app.title} — в продаже` : `${app.title} снято с продажи`, { description: res.selling && res.price ? `Цена ${formatMoney(res.price, currency)}` : undefined });
      else toast.success(`Цена сохранена: ${formatMoney(res.price ?? 0, currency)}`, { silent: true, duration: 1800 });
      window.setTimeout(() => my === seq.current && setState("idle"), 1600);
    } catch (e) {
      if (my !== seq.current) return;
      // Откат к последнему сохранённому.
      setSelling(confirmed.current.selling);
      setPrice(confirmed.current.price);
      setState("idle");
      haptic.error();
      toast.error(errorMessage(e));
    }
  };

  // Цена сохраняется сама через 1,2 с после последнего изменения.
  useEffect(() => {
    if (!selling || price === null || price === confirmed.current.price || !confirmed.current.selling) return;
    if (price < 1 || price > 100_000) return;
    const t = window.setTimeout(() => void save(true, price, "price"), 1200);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [price, selling]);

  const toggle = (next: boolean) => {
    const p = next ? (price && price >= 1 ? price : suggest) : price;
    setSelling(next);
    setPrice(p);
    void save(next, p, "toggle");
  };

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0, transition: { ...springs.gentle, delay: Math.min(index, 10) * 0.035 } }}
      exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.16 } }}
    >
      <Glass radius="lg" refract={false} className={`sp-app ${selling ? "is-selling" : ""}`}>
        <div className="sp-app__main">
          <AppIcon app={{ title: app.title, color: colorFor(app.title), icon_url: app.icon_url }} size={48} shadow={selling} />
          <div className="sp-app__body">
            <span className="sp-app__title">{app.title}</span>
            <span className="sp-app__sub">
              {app.developer}
              {app.version ? ` · ${app.version}` : ""}
            </span>
            <span className="sp-app__meta">
              {app.sales > 0 ? (
                <span>
                  <b className="t-num">{app.sales}</b> {plural(app.sales, "продажа", "продажи", "продаж")}
                </span>
              ) : (
                <span>Ещё не продавалось</span>
              )}
              {!app.catalog_app_id && <span className="sp-app__new">добавится в каталог</span>}
            </span>
          </div>
          <div className="sp-app__switch">
            <span className="sp-app__switch-label">Продаю</span>
            <Toggle checked={selling} onChange={toggle} label={`Продавать ${app.title}`} busy={state === "saving"} />
          </div>
        </div>
        <AnimatePresence initial={false}>
          {selling && (
            <motion.div className="sp-app__price" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={springs.gentle}>
              <div className="sp-app__price-inner">
                <span className="sp-app__price-label">
                  Цена
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.span key={priceError ?? state} className={`sp-app__price-state ${priceError ? "is-error" : ""}`} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }}>
                      {priceError ?? (state === "saving" ? "сохраняем…" : state === "saved" ? "сохранено" : "сохраняется само")}
                    </motion.span>
                  </AnimatePresence>
                </span>
                <PriceStepper value={price} onChange={setPrice} currency={currency} invalid={!!priceError} label={`Цена ${app.title}`} />
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </Glass>
    </motion.div>
  );
}

