// Продавцы (/admin/sellers): заявки, одобренные, остановленные, отклонённые.
// Действия с комментарием; нажатие на карточку — аккаунты продавца.

import { useCallback, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { Check, ChevronRight, MessageCircle, Pause, Play, Star, X } from "lucide-react";
import { api, type AdminSeller, type SellerAction, type SellerStatus } from "../../api";
import { EmptyState, Glass, GlassButton, PageHeader, SegmentedControl, SellerAvatar, Sheet, Skeleton, SkeletonRow, TonePill } from "../../components/ui";
import { useAsync } from "../../lib/useAsync";
import { formatDate, formatNumber, formatRating, formatRelative } from "../../lib/format";
import { springs } from "../../lib/motion";
import { haptic } from "../../lib/telegram";
import { ErrorBlock } from "../seller/components/ErrorBlock";
import { ConfirmSheet } from "../seller/components/ConfirmSheet";
import { AccountStatusPill } from "../seller/components/AccountStatus";
import { StorefrontBadge } from "../seller/components/StorefrontBadge";
import { useAction } from "../seller/components/useAction";
import { fullName, userHandle } from "./components/people";
import "./components/admin.css";

type Tab = Exclude<SellerStatus, "none" | "approved"> | "approved";
const TABS: { value: Tab; label: string }[] = [
  { value: "pending", label: "Заявки" },
  { value: "approved", label: "Одобрены" },
  { value: "suspended", label: "Остановлены" },
  { value: "rejected", label: "Отклонены" },
];

const ACTIONS: Record<SellerAction, { label: string; title: string; text: string; tone: "danger" | "primary" | "success"; done: string; noteLabel: string }> = {
  approve: { label: "Одобрить", title: "Одобрить продавца?", text: "Продавец сможет добавить аккаунты и выставить приложения.", tone: "success", done: "Продавец одобрен", noteLabel: "Комментарий продавцу (необязательно)" },
  reject: { label: "Отклонить", title: "Отклонить заявку?", text: "Продавец увидит отказ и ваш комментарий.", tone: "danger", done: "Заявка отклонена", noteLabel: "Причина" },
  suspend: { label: "Остановить", title: "Остановить продажи?", text: "Все его приложения пропадут из каталога. Идущие заказы доведите до конца.", tone: "danger", done: "Продажи остановлены", noteLabel: "Причина" },
  restore: { label: "Вернуть", title: "Вернуть продажи?", text: "Приложения продавца снова появятся в каталоге.", tone: "success", done: "Продажи возвращены", noteLabel: "Комментарий (необязательно)" },
};

const ACTIONS_FOR: Record<SellerStatus, SellerAction[]> = {
  none: [],
  pending: ["approve", "reject"],
  approved: ["suspend"],
  suspended: ["restore"],
  rejected: ["approve"],
};

export default function AdminSellersPage() {
  const [params, setParams] = useSearchParams();
  const initial = (params.get("status") as Tab) || "pending";
  const [tab, setTabState] = useState<Tab>(TABS.some((t) => t.value === initial) ? initial : "pending");
  const setTab = (t: Tab) => {
    setTabState(t);
    setParams(t === "pending" ? {} : { status: t }, { replace: true });
  };
  const { data, error, reload, setData } = useAsync((signal) => api.admin.sellers(undefined, { signal }), []);
  const { run } = useAction();
  const [pending, setPending] = useState<{ seller: AdminSeller; action: SellerAction } | null>(null);
  const [open, setOpen] = useState<AdminSeller | null>(null);
  const closeConfirm = useCallback(() => setPending(null), []);
  const closeOpen = useCallback(() => setOpen(null), []);

  const items = data?.items ?? [];
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const s of items) c[s.status] = (c[s.status] ?? 0) + 1;
    return c;
  }, [items]);
  const shown = items.filter((s) => s.status === tab);

  const act = async (note: string) => {
    if (!pending) return false;
    const { seller, action } = pending;
    const res = await run(`${seller.id}:${action}`, () => api.admin.sellerAction(seller.id, action, note || undefined), ACTIONS[action].done);
    if (!res) return false;
    setData((prev) => ({ items: (prev?.items ?? []).map((s) => (s.id === res.id ? res : s)) }));
    setOpen((o) => (o && o.id === res.id ? res : o));
    return true;
  };

  return (
    <div className="page">
      <PageHeader eyebrow="Администратор" title="Продавцы" subtitle={data ? `${counts.approved ?? 0} работают · ${counts.pending ?? 0} ждут решения` : " "}>
        <div className="ap-seg-scroll">
          <SegmentedControl<Tab> label="Статус" value={tab} onChange={setTab} size="sm" block={false} options={TABS.map((t) => ({ ...t, badge: t.value === "pending" ? counts.pending || undefined : undefined }))} />
        </div>
      </PageHeader>

      {error && !data ? (
        <ErrorBlock error={error} onRetry={() => void reload()} />
      ) : !data ? (
        <div className="stack">
          <Skeleton h={190} r="xl" />
          <Skeleton h={190} r="xl" />
        </div>
      ) : (
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={tab} className="stack" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6, transition: { duration: 0.12 } }} transition={springs.gentle}>
            {shown.length === 0 ? (
              <EmptyState art="seller" title={tab === "pending" ? "Новых заявок нет" : "Здесь пусто"} text={tab === "pending" ? "Когда кто-то подаст заявку, она появится здесь." : undefined} />
            ) : (
              <AnimatePresence initial={true}>
                {shown.map((s, i) => (
                  <SellerCard key={s.id} seller={s} index={i} onOpen={() => setOpen(s)} onAction={(action) => setPending({ seller: s, action })} />
                ))}
              </AnimatePresence>
            )}
          </motion.div>
        </AnimatePresence>
      )}

      <SellerAccountsSheet seller={open} onClose={closeOpen} onAction={(action) => open && setPending({ seller: open, action })} />

      <ConfirmSheet
        open={!!pending}
        onClose={closeConfirm}
        title={pending ? ACTIONS[pending.action].title : ""}
        text={pending ? <><b>{pending.seller.display_name}</b>. {ACTIONS[pending.action].text}</> : undefined}
        confirmLabel={pending ? ACTIONS[pending.action].label : ""}
        tone={pending ? ACTIONS[pending.action].tone : "primary"}
        note={pending ? { label: ACTIONS[pending.action].noteLabel, max: 500, min: pending.action === "reject" || pending.action === "suspend" ? 3 : 0, placeholder: pending.action === "approve" ? "Например: добро пожаловать" : "Коротко, почему" } : undefined}
        onConfirm={act}
      />
    </div>
  );
}

function SellerCard({ seller: s, index, onOpen, onAction }: { seller: AdminSeller; index: number; onOpen: () => void; onAction: (a: SellerAction) => void }) {
  const actions = ACTIONS_FOR[s.status];
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0, transition: { ...springs.gentle, delay: Math.min(index, 8) * 0.05 } }}
      exit={{ opacity: 0, scale: 0.95, transition: { duration: 0.18 } }}
    >
      <Glass radius="xl" refract={false} className="ap-seller">
        <button
          type="button"
          className="ap-seller__head"
          onClick={() => {
            haptic.tap();
            onOpen();
          }}
        >
          <SellerAvatar name={s.display_name} size={48} verified={s.status === "approved"} />
          <span className="ap-seller__titles">
            <span className="ap-seller__name">{s.display_name}</span>
            <span className="ap-seller__user">
              {fullName(s.user)} · {userHandle(s.user)}
            </span>
          </span>
          <ChevronRight className="ap-chev" />
        </button>
        {s.about && <p className="ap-seller__about">{s.about}</p>}
        <div className="ap-seller__facts">
          <span className="ap-fact">
            <MessageCircle /> {s.contact}
          </span>
          {s.status !== "pending" && (
            <>
              <span className="ap-fact">
                <Star /> <b className="t-num">{formatRating(s.rating)}</b>
              </span>
              <span className="ap-fact">
                <b className="t-num">{formatNumber(s.sales)}</b> продаж
              </span>
            </>
          )}
          <span className="ap-fact">
            <b className="t-num">{s.accounts}</b> акк.
          </span>
        </div>
        <div className="ap-seller__foot">
          <span className="ap-seller__date">{s.status === "pending" ? `заявка ${formatRelative(s.submitted_at)}` : `с ${formatDate(s.submitted_at)}`}</span>
          {s.note && <span className="ap-seller__note">«{s.note}»</span>}
        </div>
        {actions.length > 0 && (
          <div className={`ap-seller__actions ap-seller__actions--${actions.length}`}>
            {actions.map((a) => (
              <GlassButton
                key={a}
                variant={ACTIONS[a].tone === "danger" ? (actions.length > 1 ? "glass" : "danger") : "success"}
                icon={a === "approve" ? <Check /> : a === "reject" ? <X /> : a === "suspend" ? <Pause /> : <Play />}
                onClick={() => onAction(a)}
              >
                {ACTIONS[a].label}
              </GlassButton>
            ))}
          </div>
        )}
      </Glass>
    </motion.div>
  );
}

function SellerAccountsSheet({ seller, onClose, onAction }: { seller: AdminSeller | null; onClose: () => void; onAction: (a: SellerAction) => void }) {
  const id = seller?.id;
  const { data, error, reload } = useAsync(async (signal) => (id ? api.admin.sellerAccounts(id, { signal }) : null), [id]);
  return (
    <Sheet open={!!seller} onClose={onClose} title={seller?.display_name} subtitle={seller ? <TonePill tone={seller.status === "approved" ? "success" : seller.status === "pending" ? "warning" : "danger"} size="sm">{TABS.find((t) => t.value === seller.status)?.label ?? seller.status}</TonePill> : undefined}>
      <div className="stack">
        <h3 className="ap-sheet-h">Аккаунты Apple ID</h3>
        {error && !data ? (
          <ErrorBlock error={error} onRetry={() => void reload()} compact />
        ) : !data ? (
          <Glass className="list-group" radius="lg" refract={false}>
            <SkeletonRow icon={36} />
            <SkeletonRow icon={36} />
          </Glass>
        ) : data.items.length === 0 ? (
          <p className="ap-muted">Аккаунтов пока нет.</p>
        ) : (
          <Glass className="list-group" radius="lg" refract={false}>
            {data.items.map((a) => (
              <div key={a.id} className="list-row ap-acc-row">
                <StorefrontBadge code={a.storefront} />
                <span className="list-row__body">
                  <span className="list-row__title">{a.apple_id_masked}</span>
                  <span className="list-row__subtitle">
                    {a.apps_selling} из {a.apps_total} в продаже · {a.sales} продаж
                  </span>
                </span>
                <AccountStatusPill account={a} />
              </div>
            ))}
          </Glass>
        )}
        {seller && ACTIONS_FOR[seller.status].length > 0 && (
          <div className="ap-sheet-actions">
            {ACTIONS_FOR[seller.status].map((a) => (
              <GlassButton key={a} block variant={ACTIONS[a].tone === "danger" ? "danger" : "success"} onClick={() => onAction(a)}>
                {ACTIONS[a].label}
              </GlassButton>
            ))}
          </div>
        )}
      </div>
    </Sheet>
  );
}
