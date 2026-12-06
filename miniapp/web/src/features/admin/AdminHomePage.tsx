// Админка (/admin): метрики площадки, разделы со счётчиками, последние события журнала.

import { useNavigate } from "react-router-dom";
import { m as motion } from "motion/react";
import { AppWindow, ArrowRight, BadgeCheck, ClipboardList, HandCoins, History, KeyRound, ShieldAlert, Store, Users, UserPlus } from "lucide-react";
import { api } from "../../api";
import { Glass, ListRow, PageHeader, Skeleton, SkeletonRow, StatCard, TonePill } from "../../components/ui";
import { useAsync, useInterval } from "../../lib/useAsync";
import { formatMoney, formatRelative } from "../../lib/format";
import { rise } from "../../lib/motion";
import { ErrorBlock } from "../seller/components/ErrorBlock";
import { auditLabel, auditTarget, auditTone } from "./components/audit";
import "./components/admin.css";

export default function AdminHomePage() {
  const navigate = useNavigate();
  const stats = useAsync((signal) => api.admin.stats({ signal }), []);
  const audit = useAsync((signal) => api.admin.audit(5, { signal }), []);
  useInterval(() => void stats.reload(true), 20_000);
  const d = stats.data;

  return (
    <div className="page has-tabbar">
      <PageHeader eyebrow="Администратор" title="Обзор" subtitle={d ? `${d.orders_total} заказов за всё время` : " "} />

      {stats.error && !d ? (
        <ErrorBlock error={stats.error} onRetry={() => void stats.reload()} />
      ) : !d ? (
        // Та же сетка, что у загруженных карточек (широкая, 6 обычных, широкая) и их высоты —
        // без сдвига раскладки при загрузке (было CLS ≈ 0,19).
        <div className="stat-grid" aria-hidden="true">
          <Skeleton h={158} r="xl" style={{ gridColumn: "1 / -1" }} />
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} h={123} r="xl" />
          ))}
          <Skeleton h={118} r="xl" style={{ gridColumn: "1 / -1" }} />
        </div>
      ) : (
        <div className="stat-grid">
          <motion.div className="ap-wide" {...rise(0)}>
            <StatCard wide label="Оборот" value={d.revenue} format="money" icon={<Store />} spark={d.revenue_7d} caption="последние 7 дней на графике" />
          </motion.div>
          <motion.div {...rise(1)}>
            <StatCard
              label="Выплаты"
              value={d.payouts_pending}
              icon={<HandCoins />}
              tone="sun"
              caption={d.payouts_pending ? `ждут ${formatMoney(d.payouts_pending_sum, d.currency)}` : "все выплачены"}
              onClick={() => navigate("/admin/payouts")}
            />
          </motion.div>
          <motion.div {...rise(1)}>
            <StatCard label="Заказов сегодня" value={d.orders_today} icon={<ClipboardList />} tone="lime" onClick={() => navigate("/admin/orders")} />
          </motion.div>
          <motion.div {...rise(2)}>
            <StatCard label="Открытые споры" value={d.disputes_open} icon={<ShieldAlert />} tone="grapefruit" caption={d.disputes_open ? "нужно решение" : "всё спокойно"} onClick={() => navigate("/admin/orders?status=disputed")} />
          </motion.div>
          <motion.div {...rise(3)}>
            <StatCard label="Заявки" value={d.sellers_pending} icon={<UserPlus />} tone="sun" caption="ждут проверки" onClick={() => navigate("/admin/sellers")} />
          </motion.div>
          <motion.div {...rise(4)}>
            <StatCard label="Продавцы" value={d.sellers} icon={<BadgeCheck />} tone="berry" onClick={() => navigate("/admin/sellers?status=approved")} />
          </motion.div>
          <motion.div {...rise(5)}>
            <StatCard label="Аккаунты" value={d.accounts} icon={<KeyRound />} tone="tangerine" caption={`${d.accounts_busy} заняты заказами`} />
          </motion.div>
          <motion.div className="ap-wide" {...rise(6)}>
            <StatCard label="Пользователи" value={d.users} icon={<Users />} tone="lime" onClick={() => navigate("/admin/users")} />
          </motion.div>
        </div>
      )}

      <section className="section">
        <h2 className="section-title">Разделы</h2>
        <Glass className="list-group" radius="xl" refract={false}>
          <ListRow
            lead={<span className="list-row__lead-icon"><BadgeCheck /></span>}
            title="Продавцы"
            subtitle={d ? `${d.sellers} работают` : " "}
            trail={d && d.sellers_pending > 0 ? <TonePill tone="warning" live size="sm">{d.sellers_pending} {d.sellers_pending === 1 ? "заявка" : "заявки"}</TonePill> : undefined}
            chevron
            onClick={() => navigate("/admin/sellers")}
          />
          <ListRow
            lead={<span className="list-row__lead-icon"><ClipboardList /></span>}
            title="Заказы и споры"
            subtitle={d ? `${d.orders_today} сегодня` : " "}
            trail={d && d.disputes_open > 0 ? <TonePill tone="danger" live size="sm">{d.disputes_open} спор</TonePill> : undefined}
            chevron
            onClick={() => navigate(d && d.disputes_open > 0 ? "/admin/orders?status=disputed" : "/admin/orders")}
          />
          <ListRow
            lead={<span className="list-row__lead-icon"><HandCoins /></span>}
            title="Выплаты продавцам"
            subtitle={d ? (d.payouts_pending ? `${formatMoney(d.payouts_pending_sum, d.currency)} ждут перевода` : "Новых заявок нет") : " "}
            trail={d && d.payouts_pending > 0 ? <TonePill tone="warning" live size="sm">{d.payouts_pending}</TonePill> : undefined}
            chevron
            onClick={() => navigate("/admin/payouts")}
          />
          <ListRow lead={<span className="list-row__lead-icon"><AppWindow /></span>} title="Каталог" subtitle="Приложения, цвета, скрытие" chevron onClick={() => navigate("/admin/apps")} />
          <ListRow lead={<span className="list-row__lead-icon"><Users /></span>} title="Пользователи" subtitle={d ? `${d.users} человек` : " "} chevron onClick={() => navigate("/admin/users")} />
          <ListRow lead={<span className="list-row__lead-icon"><History /></span>} title="Журнал действий" chevron onClick={() => navigate("/admin/audit")} />
        </Glass>
      </section>

      <section className="section">
        <div className="sp-section-head">
          <h2 className="section-title">Последние события</h2>
          <button type="button" className="sp-link" onClick={() => navigate("/admin/audit")}>
            Журнал <ArrowRight />
          </button>
        </div>
        {!audit.data ? (
          <Glass className="list-group" radius="xl" refract={false}>
            <SkeletonRow icon={32} />
            <SkeletonRow icon={32} />
            <SkeletonRow icon={32} />
          </Glass>
        ) : (
          <Glass className="list-group ap-feed" radius="xl" refract={false}>
            {audit.data.items.map((e, i) => (
              <motion.div key={e.id} className="ap-feed__row" {...rise(i + 3)}>
                <span className={`ap-dot ap-dot--${auditTone(e.action)}`} />
                <span className="ap-feed__body">
                  <span className="ap-feed__title">
                    <b>{e.actor_label}</b> · {auditLabel(e.action).toLowerCase()}
                  </span>
                  <span className="ap-feed__sub">
                    {auditTarget(e.target)} · {formatRelative(e.at)}
                  </span>
                </span>
              </motion.div>
            ))}
          </Glass>
        )}
      </section>
    </div>
  );
}
