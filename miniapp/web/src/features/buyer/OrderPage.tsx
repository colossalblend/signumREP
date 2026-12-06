// Экран заказа (/orders/:orderId) — открывается и по кнопке «Продолжить» из бота (холодный старт).
// Сверху: приложение и статус. Затем «Установить» с короткой инструкцией, ниже — «Данные для входа»
// и «Код подтверждения», в конце «Всё установилось» / «Есть проблема».

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { AnimatePresence, m as motion } from "motion/react";
import { CircleAlert, Clock3, Download, RefreshCw, RotateCcw, Search, Undo2 } from "lucide-react";
import { api, errorMessage } from "../../api";
import type { Credentials, Order } from "../../api/types";
import { AppIcon, EmptyState, Glass, GlassButton, PageHeader, Price, Skeleton, StatusPill, SuccessBurst, toast } from "../../components/ui";
import { appStoreUrl, confirmDialog, haptic, openExternal } from "../../lib/telegram";
import { usePollOrder } from "../../lib/payments";
import { formatCountdown, formatDateTime } from "../../lib/format";
import { storefrontLabel } from "../../lib/labels";
import { useAsync, useNow } from "../../lib/useAsync";
import { springs } from "../../lib/motion";
import { PaymentWaiting } from "./components/PaymentWaiting";
import { CredentialsBlock } from "./components/CredentialsBlock";
import { TwoFaBlock } from "./components/TwoFaBlock";
import { DisputeSheet } from "./components/DisputeSheet";
import { useHiddenTooLong } from "./lib";
import "./buyer.css";

type Moment = "paid" | "completed" | null;

export default function OrderPage() {
  const { orderId = "" } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { data: order, error, setData, reload } = useAsync((signal) => api.orders.get(orderId, { signal }), [orderId]);
  // Данные для входа — только в памяти этого экрана.
  const [creds, setCreds] = useState<Credentials | null>(null);
  const [revealing, setRevealing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [disputeOpen, setDisputeOpen] = useState(false);
  const [arrivedPaid] = useState(() => !!(location.state as { justPaid?: boolean } | null)?.justPaid);
  const [moment, setMoment] = useState<Moment>(arrivedPaid ? "paid" : null);
  // Вибро при оплате уже было в шите оформления — здесь только если оплату увидели на этом экране.
  const [paidHere, setPaidHere] = useState(false);
  const now = useNow(1000);
  const credsRef = useRef<Credentials | null>(null);
  credsRef.current = creds;

  // Флаг «только что оплатили» — одноразовый: на «Назад/Вперёд» не повторяем.
  useEffect(() => {
    if (arrivedPaid) navigate(location.pathname, { replace: true, state: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const forget = useCallback(() => setCreds(null), []);
  useEffect(() => () => setCreds(null), [orderId]);
  useHiddenTooLong(60_000, forget);

  const onPolled = useCallback(
    (next: Order) => {
      setData((prev) => {
        if (prev?.status === "pending_payment" && (next.status === "paid" || next.status === "delivered")) {
          setMoment("paid");
          setPaidHere(true);
        }
        return next;
      });
    },
    [setData],
  );
  usePollOrder(order, (id) => api.orders.get(id), onPolled);

  const active = order?.status === "paid" || order?.status === "delivered";
  const accessLeft = order?.access_until ? new Date(order.access_until).getTime() - now : null;
  const accessOver = accessLeft !== null && accessLeft <= 0;

  // Доступ закрыт или заказ ушёл из активных — стираем данные.
  useEffect(() => {
    if ((!active || accessOver) && credsRef.current) setCreds(null);
  }, [active, accessOver]);

  // Доступ кончился — перечитаем заказ (сервер переведёт его в «Готово»).
  useEffect(() => {
    if (active && accessOver) void reload(true);
  }, [active, accessOver, reload]);

  const reveal = async () => {
    if (!order || creds) return;
    setRevealing(true);
    try {
      const c = await api.orders.reveal(order.id);
      setCreds(c);
      haptic.success();
      if (order.status === "paid") setData({ ...order, status: "delivered", revealed: true });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setRevealing(false);
    }
  };

  const confirm = async () => {
    if (!order) return;
    if (!(await confirmDialog("Приложение установилось? После этого данные для входа закроются."))) return;
    setConfirming(true);
    try {
      const next = await api.orders.confirm(order.id);
      setCreds(null);
      setData(next);
      setMoment("completed");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setConfirming(false);
    }
  };

  const install = () => {
    if (!order) return;
    haptic.press();
    if (!openExternal(appStoreUrl(order.app.app_store_id))) toast.error("Не получилось открыть App Store");
  };

  if (error && !order) {
    const notFound = "status" in error && (error as { status: number }).status === 404;
    return (
      <div className="page">
        <PageHeader eyebrow="Заказ" title={notFound ? "Не найден" : "Заказ"} />
        <EmptyState
          art={notFound ? "search" : "error"}
          title={notFound ? "Такого заказа нет" : "Не получилось загрузить заказ"}
          text={notFound ? "Проверьте ссылку или откройте список заказов." : "Проверьте интернет и попробуйте ещё раз."}
          action={
            notFound ? (
              <GlassButton onClick={() => navigate("/orders", { replace: true })}>Мои заказы</GlassButton>
            ) : (
              <GlassButton variant="glass" icon={<RefreshCw />} onClick={() => reload()}>
                Повторить
              </GlassButton>
            )
          }
        />
      </div>
    );
  }

  if (!order) {
    return (
      <div className="page" aria-busy="true">
        <div className="order-skel">
          <Skeleton w={72} h={72} r="squircle" />
          <div className="stack grow" style={{ gap: 10 }}>
            <Skeleton w="40%" h={12} />
            <Skeleton w="70%" h={28} />
            <Skeleton w={110} h={26} r="pill" />
          </div>
        </div>
        <Skeleton h={180} r="xl" style={{ marginTop: 24 }} />
        <Skeleton h={160} r="xl" style={{ marginTop: 12 }} />
      </div>
    );
  }

  return (
    <div className="page order-page">
      <PageHeader
        lead={<AppIcon app={order.app} size={72} />}
        eyebrow={`Заказ от ${formatDateTime(order.created_at)}`}
        title={order.app.title}
        compactTitle={order.app.title}
        subtitle={
          <span className="order-status">
            <StatusPill status={order.status} />
            {active && accessLeft !== null && !accessOver && (
              <span className="order-status__timer t-num">
                <Clock3 aria-hidden="true" />
                Доступ ещё {formatCountdown(accessLeft)}
              </span>
            )}
          </span>
        }
      />

      <AnimatePresence initial={false}>
        {moment === "paid" && active && (
          <motion.div key="paid" className="moment" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0, transition: { duration: 0.3 } }} transition={springs.gentle}>
            <MomentBurst title="Оплата прошла" text="Устанавливайте — всё ниже по шагам" withHaptic={paidHere} size={paidHere ? 110 : 88} onDone={() => setMoment(null)} />
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={active ? "active" : order.status} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8, transition: { duration: 0.14 } }} transition={springs.gentle}>
          {order.status === "pending_payment" && (
            <Glass className="block" radius="xl" refract={false}>
              <PaymentWaiting order={order} onOrder={setData} onMaybePaid={() => void reload(true)} fresh />
            </Glass>
          )}

          {active && (
            <div className="order-flow">
              <Glass className="block install" radius="xl" refract={false} tint="tangerine">
                <GlassButton size="lg" block icon={<Download />} onClick={install} haptic={false}>
                  Установить
                </GlassButton>
                <ol className="steps">
                  <Step n={1}>Войдите в App Store с данными ниже</Step>
                  <Step n={2}>Нажмите «Установить» и дождитесь загрузки</Step>
                  <Step n={3}>Выйдите из аккаунта после установки</Step>
                </ol>
              </Glass>

              <CredentialsBlock creds={creds} loading={revealing} onReveal={reveal} />
              <TwoFaBlock order={order} onOrder={setData} />

              <div className="order-final">
                <GlassButton variant="success" size="lg" block loading={confirming} onClick={confirm}>
                  Всё установилось
                </GlassButton>
                <GlassButton variant="ghost" block icon={<CircleAlert />} onClick={() => setDisputeOpen(true)}>
                  Есть проблема
                </GlassButton>
              </div>
            </div>
          )}

          {order.status === "completed" &&
            (moment === "completed" ? (
              <Glass className="block outcome outcome--lime" radius="xl" refract={false}>
                <SuccessBurst title="Готово" text="Не забудьте выйти из аккаунта продавца в App Store" />
                <GlassButton variant="glass" block onClick={() => navigate("/", { replace: true })}>
                  В Маркет
                </GlassButton>
              </Glass>
            ) : (
              <Outcome tone="lime" art={<DoneArt />} title="Приложение установлено" text="Если вы ещё в аккаунте продавца — выйдите: App Store → ваш профиль → «Выйти».">
                <GlassButton variant="glass" block onClick={() => navigate("/")}>
                  В Маркет
                </GlassButton>
              </Outcome>
            ))}

          {order.status === "disputed" && (
            <Outcome tone="grapefruit" art={<span className="outcome__icon"><Search /></span>} title="Разбираемся" text="Администратор проверит заказ и напишет в бота. Обычно это занимает до суток.">
              {order.dispute_reason && <blockquote className="outcome__quote">{order.dispute_reason}</blockquote>}
            </Outcome>
          )}

          {order.status === "refunded" && (
            <Outcome tone="neutral" art={<span className="outcome__icon"><Undo2 /></span>} title="Деньги вернули" text={order.currency === "XTR" ? "Звёзды вернулись на баланс Telegram." : "Возврат придёт на карту в течение нескольких дней."} />
          )}

          {order.status === "expired" && (
            <Outcome tone="neutral" art={<span className="outcome__icon"><Clock3 /></span>} title="Заказ не оплачен" text="Время на оплату вышло, деньги не списаны.">
              <GlassButton variant="glass" block icon={<RotateCcw />} onClick={() => navigate(`/app/${order.app.id}`)}>
                Купить снова
              </GlassButton>
            </Outcome>
          )}
        </motion.div>
      </AnimatePresence>

      <section className="section" aria-label="Подробности">
        <Glass className="block details" radius="xl" refract={false}>
          <dl className="kv">
            <dt>Продавец</dt>
            <dd>{order.seller.display_name}</dd>
            <dt>Аккаунт</dt>
            <dd>{storefrontLabel(order.storefront)}</dd>
            <dt>iPhone</dt>
            <dd>
              {order.device.model}, iOS {order.device.ios}
            </dd>
            {order.paid_at && (
              <>
                <dt>Оплачен</dt>
                <dd>{formatDateTime(order.paid_at)}</dd>
              </>
            )}
            <dt>Сумма</dt>
            <dd>
              <Price amount={order.price} currency={order.currency} />
            </dd>
          </dl>
          <div className="details__id t-xs t-faint">Номер заказа: {order.id}</div>
        </Glass>
      </section>

      <DisputeSheet open={disputeOpen} onClose={() => setDisputeOpen(false)} order={order} onOrder={(o) => (setCreds(null), setData(o))} />
    </div>
  );
}

function MomentBurst({ title, text, withHaptic, size, onDone }: { title: string; text: string; withHaptic: boolean; size: number; onDone: () => void }) {
  // Через пару секунд сворачиваем, чтобы не мешал инструкции.
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const t = window.setTimeout(() => done.current(), 2800);
    return () => window.clearTimeout(t);
  }, []);
  return (
    <div className="moment__inner">
      <SuccessBurst size={size} title={title} text={text} withHaptic={withHaptic} />
    </div>
  );
}

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <motion.li className="step" initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ ...springs.gentle, delay: 0.1 + n * 0.06 }}>
      <span className="step__n t-num" aria-hidden="true">
        {n}
      </span>
      <span>{children}</span>
    </motion.li>
  );
}

function Outcome({ tone, art, title, text, children }: { tone: "lime" | "grapefruit" | "neutral"; art: ReactNode; title: string; text: string; children?: ReactNode }) {
  return (
    <Glass className={`block outcome outcome--${tone}`} radius="xl" refract={false}>
      <motion.div className="outcome__art" initial={{ scale: 0.6, rotate: -10, opacity: 0 }} animate={{ scale: 1, rotate: 0, opacity: 1 }} transition={springs.bouncy}>
        {art}
      </motion.div>
      <h2 className="t-h2 outcome__title">{title}</h2>
      <p className="outcome__text">{text}</p>
      {children && <div className="outcome__extra">{children}</div>}
    </Glass>
  );
}

function DoneArt() {
  return (
    <svg viewBox="0 0 64 64" width="64" height="64" aria-hidden="true">
      <defs>
        <radialGradient id="done-fill" cx="0.35" cy="0.3" r="0.8">
          <stop offset="0" stopColor="#EFFFB0" />
          <stop offset="0.6" stopColor="#C4F03A" />
          <stop offset="1" stopColor="#8DBB12" />
        </radialGradient>
      </defs>
      <circle cx="32" cy="32" r="28" fill="url(#done-fill)" />
      <ellipse cx="24" cy="18" rx="12" ry="5" fill="#fff" opacity="0.4" transform="rotate(-28 24 18)" />
      <path d="M20 33 L28 41 L45 23" fill="none" stroke="#1A2203" strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
