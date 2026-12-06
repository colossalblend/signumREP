// Оформление в одном шите: iPhone → оплата → «Ждём оплату» → успех → экран заказа.
// Поток: DevicePicker (PUT /me/device) → POST /orders → openPayment() → usePollOrder → paid.

import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AnimatePresence, m as motion } from "motion/react";
import { ChevronRight, ShieldCheck } from "lucide-react";
import { api, errorMessage, isApiError, newIdempotencyKey } from "../../api";
import type { AppDetail, BuyerDevice, Offer, Order } from "../../api/types";
import { AppIcon, Glass, GlassButton, Price, SellerAvatar, Sheet, SuccessBurst, toast } from "../../components/ui";
import { TermsSheet } from "../legal/TermsSheet";
import { formatMoney } from "../../lib/format";
import { openPayment, usePollOrder } from "../../lib/payments";
import { haptic } from "../../lib/telegram";
import { storefrontLabel } from "../../lib/labels";
import { springs } from "../../lib/motion";
import { useMe } from "../../app/MeProvider";
import DevicePicker from "./DevicePicker";
import { PaymentWaiting } from "./components/PaymentWaiting";
import { PhoneGlyph } from "./components/PhoneGlyph";
import { Rating } from "../shared/Rating";
import { useMeasuredHeight, iosTooOld } from "./lib";
import "./buyer.css";

export interface CheckoutSheetProps {
  open: boolean;
  onClose: () => void;
  app: AppDetail | null;
  offer: Offer | null;
  /** Заказ создан — аккаунт продавца занят, список предложений стоит обновить. */
  onOrderCreated?: () => void;
}

type Step = "device" | "pay" | "waiting" | "paid";

const TITLES: Record<Step, string> = {
  device: "Ваш iPhone",
  pay: "Оплата",
  waiting: "Оплата",
  paid: "Готово",
};

export default function CheckoutSheet({ open, onClose, app, offer, onOrderCreated }: CheckoutSheetProps) {
  const { me } = useMe();
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>("device");
  const [device, setDevice] = useState<BuyerDevice | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [busy, setBusy] = useState(false);
  const key = useRef(newIdempotencyKey());
  const [bodyRef, height] = useMeasuredHeight<HTMLDivElement>();
  const [termsOpen, setTermsOpen] = useState(false);

  // Сохранённый iPhone (лежит в профиле на сервере) подставляется сразу: если он
  // подходит приложению, выбор пропускаем и открываем оплату. Сменить — тапом по строке iPhone.
  const savedOk = !!me?.device && !!app && !iosTooOld(me.device.ios, app.min_ios);
  const [changing, setChanging] = useState(false);

  useEffect(() => {
    if (!open) return;
    setStep(savedOk && me?.device ? "pay" : "device");
    setDevice(savedOk && me?.device ? me.device : null);
    setChanging(false);
    setOrder(null);
    key.current = newIdempotencyKey();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- только при открытии
  }, [open, offer?.id]);

  const onUpdate = useCallback((next: Order) => setOrder(next), []);
  usePollOrder(step === "waiting" ? order : null, (id) => api.orders.get(id), onUpdate);

  // Оплата пришла — сочный момент и переход к заказу.
  useEffect(() => {
    if (!order || step !== "waiting") return;
    if (order.status === "pending_payment") return;
    if (order.status === "paid" || order.status === "delivered") {
      setStep("paid");
      return;
    }
    // Отменили или время вышло — назад к выбору.
    onClose();
    if (order.status === "expired") onOrderCreated?.();
  }, [order, step, navigate, onClose, onOrderCreated]);

  // Даём успеху прозвучать и уводим на экран заказа.
  const paidId = step === "paid" ? order?.id : undefined;
  useEffect(() => {
    if (!paidId) return;
    const t = window.setTimeout(() => {
      onClose();
      navigate(`/orders/${paidId}`, { state: { justPaid: true } });
    }, 1700);
    return () => window.clearTimeout(t);
  }, [paidId, navigate, onClose]);

  const recheck = async () => {
    if (!order) return;
    try {
      setOrder(await api.orders.get(order.id));
    } catch {
      /* опрос повторит */
    }
  };

  const pay = async () => {
    if (!offer || !device) return;
    setBusy(true);
    try {
      const res = await api.orders.create({ offer_id: offer.id, device }, { idempotencyKey: key.current });
      setOrder(res.order);
      setStep("waiting");
      onOrderCreated?.();
      const outcome = await openPayment(res);
      if (outcome === "failed") toast.error("Не получилось открыть оплату. Нажмите «Открыть оплату ещё раз»");
      if (outcome === "paid" || outcome === "pending") void (async () => setOrder(await api.orders.get(res.order.id)))().catch(() => undefined);
    } catch (e) {
      haptic.error();
      toast.error(errorMessage(e));
      if (isApiError(e) && (e.code === "account_busy" || e.status === 404)) {
        onOrderCreated?.();
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  // Закрыли шит во время ожидания — заказ никуда не делся, ведём к нему.
  const close = () => {
    if (step === "waiting" && order?.status === "pending_payment") {
      onClose();
      navigate(`/orders/${order.id}`);
      return;
    }
    onClose();
  };

  const currency = me?.currency ?? "RUB";

  return (
    <>
    <Sheet open={open} onClose={close} dismissible={!busy && step !== "paid"} title={TITLES[step]} subtitle={step === "device" ? "Проверим, что приложение встанет" : undefined}>
      <motion.div className="checkout" animate={{ height }} transition={springs.gentle} style={{ overflow: "hidden" }}>
        <div ref={bodyRef} className="checkout__inner">
          <AnimatePresence mode="wait" initial={false}>
            {step === "device" && app && (
              <motion.div key="device" initial={{ opacity: 0, x: -24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24, transition: { duration: 0.14 } }} transition={springs.gentle}>
                <DevicePicker
                  initial={changing ? device ?? me?.device : me?.device}
                  minIos={app.min_ios}
                  skipSummary={changing}
                  onConfirm={(d) => {
                    setDevice(d);
                    setStep("pay");
                  }}
                />
              </motion.div>
            )}

            {step === "pay" && app && offer && device && (
              <motion.div key="pay" className="stack" style={{ gap: 16 }} initial={{ opacity: 0, x: 28 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24, transition: { duration: 0.14 } }} transition={springs.gentle}>
                <Glass className="receipt" radius="xl" refract={false}>
                  <div className="receipt__app">
                    <AppIcon app={app} size={52} />
                    <span className="receipt__app-text">
                      <span className="receipt__title">{app.title}</span>
                      <span className="t-xs t-faint">{app.developer}</span>
                    </span>
                  </div>
                  <div className="receipt__rows">
                    <div className="receipt__row">
                      <SellerAvatar name={offer.seller.display_name} size={32} verified={offer.seller.verified} />
                      <span className="receipt__row-text">
                        <span className="receipt__k">Продавец</span>
                        <span className="receipt__v">
                          {offer.seller.display_name} <Rating value={offer.seller.rating} />
                        </span>
                      </span>
                      <span className="receipt__aside">Аккаунт: {storefrontLabel(offer.storefront)}</span>
                    </div>
                    <button type="button" className="receipt__row receipt__row--btn" onClick={() => {
                        setChanging(true);
                        setStep("device");
                      }} aria-label={`iPhone: ${device.model}, iOS ${device.ios}. Изменить`}>
                      <span className="receipt__phone">
                        <PhoneGlyph model={device.model} size={30} />
                      </span>
                      <span className="receipt__row-text">
                        <span className="receipt__k">iPhone</span>
                        <span className="receipt__v">
                          {device.model}, iOS {device.ios}
                        </span>
                      </span>
                      <ChevronRight className="receipt__chev" aria-hidden="true" />
                    </button>
                  </div>
                  <div className="receipt__total">
                    <span>К оплате</span>
                    <Price amount={offer.price} currency={currency} size="lg" />
                  </div>
                </Glass>
                <p className="checkout__next">
                  <ShieldCheck aria-hidden="true" />
                  <span>Сразу после оплаты откроются данные для входа и кнопка установки. На всё — 24 часа.</span>
                </p>
                <p className="checkout__terms">
                  Нажимая «Оплатить», вы соглашаетесь с{" "}
                  <button type="button" className="checkout__terms-link" onClick={() => (haptic.tap(), setTermsOpen(true))}>
                    правилами покупки
                  </button>
                  . Если приложение установится успешно, услуга считается оказанной и деньги не возвращаются.
                </p>
                <GlassButton size="lg" block loading={busy} onClick={pay}>
                  Оплатить {formatMoney(offer.price, currency)}
                </GlassButton>
              </motion.div>
            )}

            {step === "waiting" && order && (
              <motion.div key="waiting" initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.14 } }} transition={springs.gentle}>
                <PaymentWaiting order={order} onOrder={setOrder} onMaybePaid={recheck} />
              </motion.div>
            )}

            {step === "paid" && (
              <motion.div key="paid" className="checkout__paid" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                <SuccessBurst title="Оплата прошла" text="Открываем заказ — можно устанавливать" />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </motion.div>
    </Sheet>
    <TermsSheet open={termsOpen} onClose={() => setTermsOpen(false)} />
    </>
  );
}
