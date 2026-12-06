// Пользователи (/admin/users): поиск по имени, @нику или id; блокировка с комментарием.

import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, m as motion } from "motion/react";
import { Ban, ChevronRight, ShieldCheck } from "lucide-react";
import { api, type AdminUser } from "../../api";
import { EmptyState, Glass, GlassButton, PageHeader, SellerAvatar, Sheet, SkeletonRow, TonePill, useCurrency } from "../../components/ui";
import { useAsync } from "../../lib/useAsync";
import { formatDate, formatMoney, formatNumber } from "../../lib/format";
import { ROLE_LABEL } from "../../lib/labels";
import { springs } from "../../lib/motion";
import { haptic } from "../../lib/telegram";
import { ErrorBlock } from "../seller/components/ErrorBlock";
import { ConfirmSheet } from "../seller/components/ConfirmSheet";
import { SearchField } from "../seller/components/SearchField";
import { useAction } from "../seller/components/useAction";
import { fullName, userHandle } from "./components/people";
import "./components/admin.css";

export default function AdminUsersPage() {
  const currency = useCurrency();
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(query.trim().slice(0, 64)), 300);
    return () => window.clearTimeout(t);
  }, [query]);
  const { data, error, loading, reload, setData } = useAsync((signal) => api.admin.users(debounced || undefined, { signal }), [debounced]);
  const { run } = useAction();
  const [open, setOpen] = useState<AdminUser | null>(null);
  const [confirm, setConfirm] = useState<AdminUser | null>(null);
  const closeOpen = useCallback(() => setOpen(null), []);
  const closeConfirm = useCallback(() => setConfirm(null), []);

  const items = data?.items ?? [];

  const act = async (note: string) => {
    if (!confirm) return false;
    const u = confirm;
    const action = u.banned ? "unban" : "ban";
    const res = await run(action, () => api.admin.userAction(u.user.id, action, note || undefined), u.banned ? `${fullName(u.user)} разблокирован` : `${fullName(u.user)} заблокирован`);
    if (!res) return false;
    setData((prev) => ({ items: (prev?.items ?? []).map((x) => (x.user.id === res.user.id ? res : x)) }));
    setOpen((o) => (o && o.user.id === res.user.id ? res : o));
    return true;
  };

  return (
    <div className="page">
      <PageHeader eyebrow="Администратор" title="Люди" subtitle={data ? `${items.length} ${debounced ? "найдено" : "пользователей"}` : " "}>
        <SearchField value={query} onChange={setQuery} placeholder="Имя, @ник или id" label="Поиск пользователей" />
      </PageHeader>

      {error && !data ? (
        <ErrorBlock error={error} onRetry={() => void reload()} />
      ) : !data ? (
        <Glass className="list-group" radius="xl" refract={false}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <SkeletonRow key={i} icon={44} />
          ))}
        </Glass>
      ) : items.length === 0 ? (
        <EmptyState art="search" title="Никого не нашли" text="Проверьте имя или id." />
      ) : (
        <Glass className={`list-group ${loading ? "ap-loading" : ""}`} radius="xl" refract={false}>
          <AnimatePresence initial={false}>
            {items.map((u, i) => (
              <motion.button
                key={u.user.id}
                layout
                type="button"
                className={`list-row ap-user ${u.banned ? "is-banned" : ""}`}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0, transition: { ...springs.gentle, delay: Math.min(i, 12) * 0.025 } }}
                exit={{ opacity: 0 }}
                onClick={() => {
                  haptic.tap();
                  setOpen(u);
                }}
              >
                <SellerAvatar name={fullName(u.user)} size={44} />
                <span className="list-row__body">
                  <span className="list-row__title ap-user__name">
                    {fullName(u.user)}
                    {u.banned && (
                      <TonePill tone="danger" size="sm" icon={<Ban />}>
                        Заблокирован
                      </TonePill>
                    )}
                  </span>
                  <span className="list-row__subtitle">{userHandle(u.user)}</span>
                  <span className="ap-user__roles">
                    {u.roles
                      .filter((r) => r !== "buyer")
                      .map((r) => (
                        <span key={r} className={`ap-role ap-role--${r}`}>
                          {ROLE_LABEL[r]}
                        </span>
                      ))}
                    <span className="ap-user__stat t-num">
                      {u.orders} зак. · {formatMoney(u.spent, currency)}
                    </span>
                  </span>
                </span>
                <ChevronRight className="ap-chev" />
              </motion.button>
            ))}
          </AnimatePresence>
        </Glass>
      )}

      <Sheet
        open={!!open}
        onClose={closeOpen}
        title={open ? fullName(open.user) : undefined}
        subtitle={open ? userHandle(open.user) : undefined}
        footer={
          open && !open.roles.includes("admin") ? (
            <GlassButton size="lg" block variant={open.banned ? "success" : "danger"} icon={open.banned ? <ShieldCheck /> : <Ban />} onClick={() => setConfirm(open)}>
              {open.banned ? "Разблокировать" : "Заблокировать"}
            </GlassButton>
          ) : undefined
        }
      >
        {open && (
          <div className="stack">
            <div className="ap-user-head">
              <SellerAvatar name={fullName(open.user)} size={64} ring />
              <div className="ap-user-head__roles">
                {open.roles.map((r) => (
                  <span key={r} className={`ap-role ap-role--${r}`}>
                    {ROLE_LABEL[r]}
                  </span>
                ))}
                {open.banned && (
                  <TonePill tone="danger" size="sm" icon={<Ban />}>
                    Заблокирован
                  </TonePill>
                )}
              </div>
            </div>
            <dl className="ap-kv">
              <dt>id</dt>
              <dd className="t-num">{open.user.id}</dd>
              <dt>Заказов</dt>
              <dd className="t-num">{formatNumber(open.orders)}</dd>
              <dt>Потратил</dt>
              <dd className="t-num">{formatMoney(open.spent, currency)}</dd>
              <dt>С нами с</dt>
              <dd>{formatDate(open.created_at)}</dd>
            </dl>
            {open.roles.includes("admin") && <p className="ap-muted">Администратора заблокировать нельзя.</p>}
          </div>
        )}
      </Sheet>

      <ConfirmSheet
        open={!!confirm}
        onClose={closeConfirm}
        title={confirm?.banned ? "Разблокировать?" : "Заблокировать?"}
        text={confirm ? (confirm.banned ? `${fullName(confirm.user)} снова сможет покупать и продавать.` : `${fullName(confirm.user)} не сможет покупать и продавать. Идущие заказы останутся.`) : undefined}
        confirmLabel={confirm?.banned ? "Разблокировать" : "Заблокировать"}
        tone={confirm?.banned ? "success" : "danger"}
        note={{ label: confirm?.banned ? "Комментарий (необязательно)" : "Причина", min: confirm?.banned ? 0 : 3, max: 500, placeholder: confirm?.banned ? "" : "Например: массовые споры без причины" }}
        onConfirm={act}
      />
    </div>
  );
}
