// Журнал (/admin/audit): события по дням, фильтр по типу.

import { useMemo, useState } from "react";
import { AnimatePresence, m as motion } from "motion/react";
import { api } from "../../api";
import { Chip, EmptyState, Glass, PageHeader, Skeleton } from "../../components/ui";
import { useAsync } from "../../lib/useAsync";
import { formatDate, formatTime } from "../../lib/format";
import { springs } from "../../lib/motion";
import { ErrorBlock } from "../seller/components/ErrorBlock";
import { AUDIT_GROUPS, auditGroup, auditLabel, auditTarget, auditTone, type AuditGroup } from "./components/audit";
import "./components/admin.css";

function dayTitle(iso: string): string {
  const d = new Date(iso);
  if (d.toDateString() === new Date().toDateString()) return "Сегодня";
  if (d.toDateString() === new Date(Date.now() - 86_400_000).toDateString()) return "Вчера";
  return formatDate(iso);
}

export default function AdminAuditPage() {
  const { data, error, reload } = useAsync((signal) => api.admin.audit(200, { signal }), []);
  const [group, setGroup] = useState<AuditGroup | "all">("all");
  const items = data?.items ?? [];
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const e of items) {
      const g = auditGroup(e.action);
      if (g) c[g] = (c[g] ?? 0) + 1;
    }
    return c;
  }, [items]);
  const days = useMemo(() => {
    const out: { day: string; items: typeof items }[] = [];
    for (const e of items) {
      if (group !== "all" && auditGroup(e.action) !== group) continue;
      const k = dayTitle(e.at);
      const last = out[out.length - 1];
      if (last && last.day === k) last.items.push(e);
      else out.push({ day: k, items: [e] });
    }
    return out;
  }, [items, group]);

  return (
    <div className="page">
      <PageHeader eyebrow="Администратор" title="Журнал" subtitle={data ? `${items.length} последних событий` : " "}>
        <div className="h-scroll ap-chips">
          <Chip selected={group === "all"} count={items.length} onClick={() => setGroup("all")}>
            Все
          </Chip>
          {AUDIT_GROUPS.filter((g) => counts[g.id]).map((g) => (
            <Chip key={g.id} selected={group === g.id} count={counts[g.id]} onClick={() => setGroup(g.id)}>
              {g.label}
            </Chip>
          ))}
        </div>
      </PageHeader>

      {error && !data ? (
        <ErrorBlock error={error} onRetry={() => void reload()} />
      ) : !data ? (
        <div className="stack">
          <Skeleton h={22} w={120} />
          <Skeleton h={260} r="xl" />
        </div>
      ) : days.length === 0 ? (
        <EmptyState art="soon" title="Событий нет" />
      ) : (
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={group} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.1 } }} transition={springs.gentle}>
            {days.map((d, di) => (
              <section key={d.day} className="section">
                <h2 className="section-title">{d.day}</h2>
                <Glass radius="xl" refract={false} className="ap-timeline">
                  {d.items.map((e, i) => (
                    <motion.div key={e.id} className="ap-tl" initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ ...springs.gentle, delay: Math.min(di * 4 + i, 14) * 0.03 }}>
                      <span className="ap-tl__rail">
                        <span className={`ap-dot ap-dot--${auditTone(e.action)}`} />
                      </span>
                      <span className="ap-tl__body">
                        <span className="ap-tl__top">
                          <b>{auditLabel(e.action)}</b>
                          <span className="ap-tl__time t-num">{formatTime(e.at)}</span>
                        </span>
                        <span className="ap-tl__who">
                          {e.actor_label} → {auditTarget(e.target)}
                        </span>
                        {e.details && <span className="ap-tl__details">{e.details}</span>}
                      </span>
                    </motion.div>
                  ))}
                </Glass>
              </section>
            ))}
          </motion.div>
        </AnimatePresence>
      )}
    </div>
  );
}
