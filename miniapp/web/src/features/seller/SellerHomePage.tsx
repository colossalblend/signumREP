// Кабинет продавца (/seller): баланс, продажи за неделю, запросы кодов, счётчики и последние заказы.

import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { m as motion } from "motion/react";
import { ArrowRight, ArrowUpRight, ChevronRight, KeyRound, LayoutGrid, Lock, MessageSquareCode, Plus, ShoppingBag, Users } from "lucide-react";
import { api } from "../../api";
import { AnimatedNumber, AppIcon, Glass, GlassButton, PageHeader, Skeleton, SkeletonRow, Sparkline, StarGlyph, StatusPill, useCurrency } from "../../components/ui";
import { useAsync, useInterval } from "../../lib/useAsync";
import { formatMoney, formatNumber, formatRelative, plural } from "../../lib/format";
import { rise, springs } from "../../lib/motion";
import { haptic } from "../../lib/telegram";
import { ErrorBlock } from "./components/ErrorBlock";
import { WithdrawSheet } from "./payouts/WithdrawSheet";
import "./components/seller.css";

const DAY_NAMES = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];

export default function SellerHomePage() {
  const navigate = useNavigate();
  const currency = useCurrency();
  const dash = useAsync((signal) => api.seller.dashboard({ signal }), []);
  const orders = useAsync((signal) => api.seller.orders({ signal }), []);
  useInterval(() => void dash.reload(true), 15_000);
  const [withdraw, setWithdraw] = useState(false);
  const d = dash.data;

  if (dash.error && !d) {
    return (
      <div className="page has-tabbar">
        <PageHeader eyebrow="Продажи" title="Кабинет" />
        <ErrorBlock error={dash.error} onRetry={() => void dash.reload()} />
      </div>
    );
  }

  const week = d?.sales_7d ?? [];
  const weekTotal = week.reduce((s, n) => s + n, 0);
  const days = week.map((_, i) => DAY_NAMES[(new Date().getDay() - (week.length - 1 - i) + 7 * 2) % 7]);

  return (
    <div className="page has-tabbar">
      <PageHeader eyebrow="Продажи" title={d?.seller.display_name ?? "Кабинет"} subtitle={d ? `Комиссия площадки ${d.commission_percent}% — уже учтена в балансе` : " "} />

      {!d ? (
        // Высоты — как у настоящих блоков (баланс, счётчики, быстрые действия): иначе при
        // загрузке весь экран прыгал вниз (CLS ≈ 0,29).
        <div className="stack" aria-hidden="true">
          <Skeleton h={368} r="xl" />
          <div className="sp-counters">
            <Skeleton h={118} r="lg" />
            <Skeleton h={118} r="lg" />
            <Skeleton h={118} r="lg" />
          </div>
          <Skeleton h={56} r="pill" />
        </div>
      ) : (
        <div className="stack">
          <motion.div {...rise(0)}>
            <Glass className="sp-balance" radius="xl" tint="tangerine" intensity="regular">
              <div className="sp-balance__top">
                <span className="sp-balance__label">Баланс</span>
                <span className="sp-balance__week">
                  <span className="t-num">{formatNumber(weekTotal)}</span> {plural(weekTotal, "продажа", "продажи", "продаж")} за 7 дней
                </span>
              </div>
              <div className="sp-balance__value t-num">
                {currency === "XTR" && <StarGlyph size={34} />}
                <AnimatedNumber value={d.balance} />
                {currency === "RUB" && <span className="sp-balance__rub">₽</span>}
              </div>
              <div className="sp-balance__pending">
                Ещё в пути: <b className="t-num">{formatMoney(d.pending_balance, currency)}</b> — придут после закрытия заказов
              </div>
              <div className="sp-balance__payout">
                <button type="button" className="sp-balance__lines" onClick={() => (haptic.tap(), navigate("/seller/payouts"))} aria-label="История выводов">
                  <span>
                    В заявках: <b className="t-num">{formatMoney(d.payout_reserved, currency)}</b>
                  </span>
                  <span>
                    Выведено: <b className="t-num">{formatMoney(d.withdrawn_total, currency)}</b>
                  </span>
                  <span className="sp-balance__history">
                    История <ArrowRight />
                  </span>
                </button>
                <GlassButton icon={<ArrowUpRight />} onClick={() => setWithdraw(true)}>
                  Вывести
                </GlassButton>
              </div>
              <div className="sp-week">
                <Sparkline data={week.length > 1 ? week : [0, 0]} width={300} height={56} tone="tangerine" label="Продажи за 7 дней" />
                <div className="sp-week__days" aria-hidden="true">
                  {days.map((name, i) => (
                    <span key={i} className={i === days.length - 1 ? "is-today" : ""}>
                      {name}
                    </span>
                  ))}
                </div>
              </div>
              <div className="sp-balance__today">
                <span>Сегодня</span>
                <b className="t-num">
                  <AnimatedNumber value={d.sales_today} />
                </b>
                <span>{plural(d.sales_today, "продажа", "продажи", "продаж")}</span>
              </div>
            </Glass>
          </motion.div>

          <motion.div {...rise(1)}>
            <Glass
              as="button"
              type="button"
              radius="xl"
              interactive
              refract={false}
              tint={d.pending_2fa > 0 ? "grapefruit" : "neutral"}
              className={`sp-codes ${d.pending_2fa > 0 ? "is-hot" : ""}`}
              onClick={() => {
                haptic.press();
                navigate("/seller/2fa");
              }}
            >
              <span className="sp-codes__icon">
                {d.pending_2fa > 0 && <span className="sp-codes__ring" />}
                <MessageSquareCode />
              </span>
              <span className="sp-codes__body">
                <span className="sp-codes__title">{d.pending_2fa > 0 ? d.pending_2fa === 1 ? "Покупатель ждёт код" : "Покупатели ждут код" : "Запросов кода нет"}</span>
                <span className="sp-codes__sub">{d.pending_2fa > 0 ? "Код живёт 5 минут — ответьте сейчас" : "Когда покупатель попросит код, он появится здесь"}</span>
              </span>
              {d.pending_2fa > 0 ? (
                <motion.span className="sp-codes__count t-num" key={d.pending_2fa} initial={{ scale: 0.4 }} animate={{ scale: 1 }} transition={springs.bouncy}>
                  {d.pending_2fa}
                </motion.span>
              ) : (
                <ChevronRight className="sp-codes__chev" />
              )}
            </Glass>
          </motion.div>

          <motion.div className="sp-counters" {...rise(2)}>
            <Counter icon={<KeyRound />} value={d.accounts_active} label={plural(d.accounts_active, "свободный аккаунт", "свободных аккаунта", "свободных аккаунтов")} tone="lime" onClick={() => navigate("/seller/accounts")} />
            <Counter icon={<Lock />} value={d.accounts_busy} label={plural(d.accounts_busy, "занят заказом", "заняты заказом", "заняты заказом")} tone="tangerine" onClick={() => navigate("/seller/accounts")} />
            <Counter icon={<LayoutGrid />} value={d.apps_selling} label={plural(d.apps_selling, "приложение в продаже", "приложения в продаже", "приложений в продаже")} tone="sun" onClick={() => navigate("/seller/accounts")} />
          </motion.div>

          <motion.div className="sp-quick" {...rise(3)}>
            <GlassButton variant="glass" size="lg" icon={<Users />} onClick={() => navigate("/seller/accounts")}>
              Аккаунты
            </GlassButton>
            <GlassButton size="lg" icon={<Plus />} onClick={() => navigate("/seller/accounts?add=1")}>
              Добавить аккаунт
            </GlassButton>
          </motion.div>
        </div>
      )}

      <WithdrawSheet open={withdraw} onClose={() => setWithdraw(false)} onCreated={() => void dash.reload(true)} onFinished={() => navigate("/seller/payouts")} />

      <section className="section">
        <div className="sp-section-head">
          <h2 className="section-title">Последние заказы</h2>
          <button type="button" className="sp-link" onClick={() => navigate("/seller/orders")}>
            Все <ArrowRight />
          </button>
        </div>
        {!orders.data ? (
          <Glass className="list-group" radius="xl" refract={false}>
            <SkeletonRow icon={40} />
            <SkeletonRow icon={40} />
            <SkeletonRow icon={40} />
          </Glass>
        ) : orders.data.items.length === 0 ? (
          <Glass className="sp-empty-mini" radius="xl" refract={false}>
            <ShoppingBag />
            <span>Заказов пока нет. Выставьте приложения на продажу — и они появятся здесь.</span>
          </Glass>
        ) : (
          <Glass className="list-group" radius="xl" refract={false}>
            {orders.data.items.slice(0, 4).map((o, i) => (
              <motion.button key={o.id} type="button" className="list-row sp-order-mini" {...rise(i + 4)} onClick={() => navigate("/seller/orders")}>
                <AppIcon app={{ title: o.app_title, color: o.app_color }} size={40} shadow={false} />
                <span className="list-row__body">
                  <span className="list-row__title">{o.app_title}</span>
                  <span className="list-row__subtitle">
                    {o.buyer_label} · {formatRelative(o.paid_at ?? o.created_at)}
                  </span>
                </span>
                <span className="sp-order-mini__trail">
                  <b className="t-num">{formatMoney(o.price, currency)}</b>
                  <StatusPill status={o.status} size="sm" />
                </span>
              </motion.button>
            ))}
          </Glass>
        )}
      </section>
    </div>
  );
}

function Counter({ icon, value, label, tone, onClick }: { icon: React.ReactNode; value: number; label: string; tone: "lime" | "tangerine" | "sun"; onClick: () => void }) {
  return (
    <Glass as="button" type="button" radius="lg" interactive refract={false} className={`sp-counter sp-counter--${tone}`} onClick={onClick}>
      <span className="sp-counter__icon">{icon}</span>
      <span className="sp-counter__value t-num">
        <AnimatedNumber value={value} />
      </span>
      <span className="sp-counter__label">{label}</span>
    </Glass>
  );
}
