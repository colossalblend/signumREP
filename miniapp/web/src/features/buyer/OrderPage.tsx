// ЗАГОТОВКА экрана заказа (/orders/:orderId) — открывается и по прямой ссылке из бота.
// Показывает основу потока: ожидание оплаты (опрос 3 с) → «Установить» → данные для входа → код.

import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { motion } from "motion/react";
import { AppWindow, KeyRound, Mail, RefreshCw } from "lucide-react";
import { api, errorMessage } from "../../api";
import type { Credentials, Order, TwoFaRequest } from "../../api/types";
import { AppIcon, EmptyState, Glass, GlassButton, OtpCode, PageHeader, Price, SecretField, Skeleton, StatusPill, SuccessBurst, toast } from "../../components/ui";
import { appStoreUrl, openExternal } from "../../lib/telegram";
import { openPayment, usePollOrder } from "../../lib/payments";
import { formatCountdown } from "../../lib/format";
import { ORDER_STATUS, storefrontLabel } from "../../lib/labels";
import { useAsync, useInterval, useNow } from "../../lib/useAsync";
import "../features.css";

export default function OrderPage() {
  const { orderId = "" } = useParams();
  const { data: order, error, setData, loading } = useAsync((signal) => api.orders.get(orderId, { signal }), [orderId]);
  const [creds, setCreds] = useState<Credentials | null>(null);
  const [twofa, setTwofa] = useState<TwoFaRequest | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [justPaid, setJustPaid] = useState(false);
  const now = useNow(1000);

  usePollOrder(order, (id) => api.orders.get(id), (next: Order) => {
    if (order?.status === "pending_payment" && next.status === "paid") setJustPaid(true);
    setData(next);
  });

  // Последний запрос кода (если уже был) — сразу при открытии.
  useEffect(() => {
    api.orders.getTwoFa(orderId).then(setTwofa, () => undefined);
  }, [orderId]);

  // Пока ждём код — опрашиваем каждые 2 с.
  useInterval(async () => {
    try {
      setTwofa(await api.orders.getTwoFa(orderId));
    } catch {
      /* ignore */
    }
  }, twofa?.status === "waiting" ? 2000 : null);

  const run = async (name: string, fn: () => Promise<void>) => {
    setBusy(name);
    try {
      await fn();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  if (error) return <div className="page"><PageHeader title="Заказ" /><EmptyState art="search" title="Заказ не найден" text="Проверьте ссылку или откройте список заказов." /></div>;
  if (loading || !order) return <div className="page"><PageHeader title="Заказ" /><Skeleton h={160} r="xl" /></div>;

  const active = order.status === "paid" || order.status === "delivered";
  return (
    <div className="page">
      <PageHeader lead={<AppIcon app={order.app} size={64} />} eyebrow="Заказ" title={order.app.title} subtitle={ORDER_STATUS[order.status].hint} />

      <Glass className="app-hero" radius="xl" refract={false}>
        <div className="row-between">
          <StatusPill status={order.status} />
          <Price amount={order.price} currency={order.currency} size="lg" />
        </div>
        <dl className="kv">
          <dt>Продавец</dt>
          <dd>{order.seller.display_name}</dd>
          <dt>Аккаунт</dt>
          <dd>{storefrontLabel(order.storefront)}</dd>
          <dt>iPhone</dt>
          <dd>{order.device.model}, iOS {order.device.ios}</dd>
        </dl>
      </Glass>

      {justPaid && <SuccessBurst title="Оплата прошла" text="Можно устанавливать" />}

      {order.status === "pending_payment" && (
        <section className="section stack">
          <p className="t-sm t-muted" style={{ margin: "0 4px" }}>
            Ждём оплату{order.pay_until ? ` · осталось ${formatCountdown(new Date(order.pay_until).getTime() - now)}` : ""}
          </p>
          <GlassButton size="lg" block loading={busy === "pay"} onClick={() => run("pay", async () => void (await openPayment(await api.orders.pay(order.id))))}>
            Оплатить
          </GlassButton>
          <GlassButton variant="ghost" block loading={busy === "cancel"} onClick={() => run("cancel", async () => setData(await api.orders.cancel(order.id)))}>
            Отменить заказ
          </GlassButton>
        </section>
      )}

      {active && (
        <motion.section className="section stack" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
          <GlassButton size="lg" block icon={<AppWindow />} onClick={() => openExternal(appStoreUrl(order.app.app_store_id))}>
            Установить
          </GlassButton>
          <h2 className="t-h3" style={{ margin: "14px 4px 0" }}>Данные для входа</h2>
          {creds ? (
            <>
              <SecretField label="Apple ID" value={creds.apple_id} masked={false} icon={<Mail />} copiedText="Apple ID скопирован" />
              <SecretField label="Пароль" value={creds.password} icon={<KeyRound />} copiedText="Пароль скопирован" />
            </>
          ) : (
            <GlassButton variant="glass" block loading={busy === "reveal"} onClick={() => run("reveal", async () => {
              setCreds(await api.orders.reveal(order.id));
              setData(await api.orders.get(order.id));
            })}>
              Показать логин и пароль
            </GlassButton>
          )}
          <h2 className="t-h3" style={{ margin: "14px 4px 0" }}>Код подтверждения</h2>
          <Glass className="card-pad" radius="xl" refract={false}>
            <OtpCode code={twofa?.code ?? null} waiting={twofa?.status === "waiting"} expiresAt={twofa?.status === "answered" ? twofa.expires_at : undefined} />
          </Glass>
          <GlassButton variant="glass" block icon={<RefreshCw />} loading={busy === "2fa"} disabled={order.twofa_requests_left === 0} onClick={() => run("2fa", async () => setTwofa(await api.orders.requestTwoFa(order.id)))}>
            Получить код · осталось {order.twofa_requests_left}
          </GlassButton>
          <div className="row" style={{ marginTop: 10 }}>
            <GlassButton variant="success" block loading={busy === "confirm"} onClick={() => run("confirm", async () => {
              setData(await api.orders.confirm(order.id));
              toast.success("Заказ закрыт");
            })}>
              Всё установилось
            </GlassButton>
            <GlassButton variant="ghost" onClick={() => toast("Форма проблемы появится здесь")}>Есть проблема</GlassButton>
          </div>
        </motion.section>
      )}

      {order.status === "completed" && !justPaid && <EmptyState compact art="soon" title="Готово" text="Приложение установлено. Спасибо за покупку." />}
      {order.dispute_reason && (
        <Glass className="card-pad section" tint="grapefruit" refract={false}>
          <div className="t-eyebrow">Проблема</div>
          <p className="t-sm" style={{ marginTop: 6 }}>{order.dispute_reason}</p>
        </Glass>
      )}
    </div>
  );
}
