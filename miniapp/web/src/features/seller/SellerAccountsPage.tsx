// Аккаунты Apple ID продавца (/seller/accounts): список со статусами и добавление нового.

import { useCallback, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { AnimatePresence, m as motion } from "motion/react";
import { ChevronRight, EyeOff, KeyRound, Plus, RefreshCw, TriangleAlert } from "lucide-react";
import { api, type AppleAccount } from "../../api";
import { EmptyState, Glass, GlassButton, IconButton, PageHeader, Skeleton } from "../../components/ui";
import { useAsync, useInterval } from "../../lib/useAsync";
import { formatRelative, plural } from "../../lib/format";
import { springs } from "../../lib/motion";
import { haptic } from "../../lib/telegram";
import { AccountLoginSheet, type LoginMode } from "./components/AccountLoginSheet";
import { AccountStatusPill } from "./components/AccountStatus";
import { StorefrontBadge } from "./components/StorefrontBadge";
import { ErrorBlock } from "./components/ErrorBlock";
import "./components/seller.css";

export default function SellerAccountsPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { data, error, reload, setData } = useAsync((signal) => api.seller.accounts({ signal }), []);
  const [sheet, setSheet] = useState<{ mode: LoginMode; account?: AppleAccount } | null>(params.get("add") ? { mode: "add" } : null);
  useInterval(() => void reload(true), sheet ? null : 20_000);

  const closeSheet = useCallback(() => {
    setSheet(null);
    if (params.get("add")) setParams({}, { replace: true });
  }, [params, setParams]);

  const upsert = useCallback(
    (a: AppleAccount) =>
      setData((prev) => {
        const items = prev?.items ?? [];
        const has = items.some((x) => x.id === a.id);
        return { items: has ? items.map((x) => (x.id === a.id ? a : x)) : [a, ...items] };
      }),
    [setData],
  );

  const items = data?.items ?? [];
  const summary = useMemo(() => {
    const free = items.filter((a) => a.status === "active").length;
    const busy = items.filter((a) => a.status === "busy").length;
    return `${free} ${plural(free, "свободен", "свободны", "свободно")} · ${busy} ${plural(busy, "занят", "заняты", "заняты")}`;
  }, [items]);

  return (
    <div className="page">
      <PageHeader
        eyebrow="Продажи"
        title="Аккаунты"
        subtitle={data ? (items.length ? summary : "Добавьте Apple ID, с которого продаёте") : " "}
        actions={<IconButton icon={<Plus />} label="Добавить аккаунт" variant="primary" onClick={() => setSheet({ mode: "add" })} />}
      />

      {error && !data ? (
        <ErrorBlock error={error} onRetry={() => void reload()} />
      ) : !data ? (
        <div className="stack">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} h={132} r="xl" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          art="key"
          title="Аккаунтов пока нет"
          text="Добавьте Apple ID с покупками — и выберите, какие приложения продавать."
          action={
            <GlassButton icon={<Plus />} onClick={() => setSheet({ mode: "add" })}>
              Добавить аккаунт
            </GlassButton>
          }
        />
      ) : (
        <motion.div className="stack" layout>
          <AnimatePresence initial={true}>
            {items.map((a, i) => (
              <AccountCard
                key={a.id}
                account={a}
                index={i}
                onOpen={() => navigate(`/seller/accounts/${a.id}`)}
                onCode={() => setSheet({ mode: "code", account: a })}
                onPassword={() => setSheet({ mode: "password", account: a })}
              />
            ))}
          </AnimatePresence>
          <GlassButton variant="glass" size="lg" block icon={<Plus />} onClick={() => setSheet({ mode: "add" })}>
            Добавить аккаунт
          </GlassButton>
        </motion.div>
      )}

      <AccountLoginSheet
        open={!!sheet}
        mode={sheet?.mode ?? "add"}
        account={sheet?.account}
        onClose={closeSheet}
        onAccount={upsert}
        onFinish={(a) => navigate(`/seller/accounts/${a.id}?new=1`)}
      />
    </div>
  );
}

function AccountCard({ account: a, index, onOpen, onCode, onPassword }: { account: AppleAccount; index: number; onOpen: () => void; onCode: () => void; onPassword: () => void }) {
  const dim = a.status === "disabled";
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 18, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1, transition: { ...springs.gentle, delay: Math.min(index, 8) * 0.05 } }}
      exit={{ opacity: 0, scale: 0.94, transition: { duration: 0.18 } }}
    >
      <Glass radius="xl" interactive refract={false} className={`sp-acc ${dim ? "is-dim" : ""} sp-acc--${a.status}`}>
        <button
          type="button"
          className="sp-acc__hit"
          aria-label={`Аккаунт ${a.apple_id_masked}`}
          onClick={() => {
            haptic.tap();
            onOpen();
          }}
        />
        <span className="sp-acc__top">
          <span className="sp-acc__avatar" aria-hidden="true">
            <KeyRound />
          </span>
          <span className="sp-acc__id">
            <span className="sp-acc__mail">{a.apple_id_masked}</span>
            <span className="sp-acc__meta">
              <StorefrontBadge code={a.storefront} />
              {a.name && <span>{a.name}</span>}
            </span>
          </span>
          <ChevronRight className="sp-acc__chev" aria-hidden="true" />
        </span>
        <span className="sp-acc__row">
          <AccountStatusPill account={a} />
          <span className="sp-acc__stats">
            <span>
              <b className="t-num">{a.apps_selling}</b> из <span className="t-num">{a.apps_total}</span> в продаже
            </span>
          </span>
        </span>
        <span className="sp-acc__foot">
          {a.last_sync_at ? (
            <span className="sp-acc__sync">
              <RefreshCw /> Покупки обновлены {formatRelative(a.last_sync_at)}
            </span>
          ) : (
            <span className="sp-acc__sync">Покупки ещё не загружены</span>
          )}
          <span className="t-num sp-acc__sales">{a.sales} {plural(a.sales, "продажа", "продажи", "продаж")}</span>
        </span>
        {a.status === "busy" && (
          <span className="sp-acc__hint sp-acc__hint--busy">
            <EyeOff /> Скрыт из каталога, пока идёт заказ
          </span>
        )}
        {a.status === "needs_code" && (
          <button
            type="button"
            className="sp-acc__hint sp-acc__hint--warn"
            onClick={() => {
              haptic.tap();
              onCode();
            }}
          >
            <KeyRound /> Введите код подтверждения, чтобы закончить вход <ChevronRight />
          </button>
        )}
        {a.status === "login_failed" && (
          <button
            type="button"
            className="sp-acc__hint sp-acc__hint--danger"
            onClick={() => {
              haptic.tap();
              onPassword();
            }}
          >
            <TriangleAlert /> {a.error ?? "Apple не пустила в аккаунт. Введите пароль заново"} <ChevronRight />
          </button>
        )}
      </Glass>
    </motion.div>
  );
}
