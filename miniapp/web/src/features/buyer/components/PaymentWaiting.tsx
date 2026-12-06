// Спокойное ожидание оплаты: «дышащая» карта, таймер ссылки, «Открыть оплату ещё раз», «Отменить».
// Опрос статуса делает родитель (usePollOrder) — этот блок только показывает и действует.

import { useState } from "react";
import { m as motion, useReducedMotion } from "motion/react";
import { CreditCard, ExternalLink, Sparkles } from "lucide-react";
import { api, errorMessage } from "../../../api";
import type { Order } from "../../../api/types";
import { GlassButton, toast } from "../../../components/ui";
import { openPayment } from "../../../lib/payments";
import { confirmDialog, haptic } from "../../../lib/telegram";
import { formatCountdown, formatMoney } from "../../../lib/format";
import { useNow } from "../../../lib/useAsync";
import { springs } from "../../../lib/motion";

export interface PaymentWaitingProps {
  order: Order;
  /** Заказ изменился (после отмены). */
  onOrder: (order: Order) => void;
  /** Окно оплаты закрыто «оплачено» (Stars) — стоит сразу перепроверить заказ. */
  onMaybePaid?: () => void;
  /** Ещё не открывали окно оплаты (экран заказа): главная кнопка — «Оплатить N ₽». */
  fresh?: boolean;
}

export function PaymentWaiting({ order, onOrder, onMaybePaid, fresh = false }: PaymentWaitingProps) {
  const reduce = useReducedMotion();
  const now = useNow(1000);
  const [busy, setBusy] = useState<"pay" | "cancel" | null>(null);
  const left = order.pay_until ? new Date(order.pay_until).getTime() - now : null;
  const over = left !== null && left <= 0;
  const Icon = order.currency === "XTR" ? Sparkles : CreditCard;

  const pay = async () => {
    setBusy("pay");
    try {
      const outcome = await openPayment(await api.orders.pay(order.id));
      if (outcome === "failed") toast.error("Не получилось открыть оплату. Попробуйте ещё раз");
      if (outcome === "paid" || outcome === "pending") onMaybePaid?.();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const cancel = async () => {
    if (!(await confirmDialog("Отменить заказ? Деньги не спишутся."))) return;
    setBusy("cancel");
    try {
      onOrder(await api.orders.cancel(order.id));
      haptic.warning();
      toast("Заказ отменён");
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="waiting" aria-live="polite">
      <div className="waiting__orb" aria-hidden="true">
        {!reduce && [0, 1, 2].map((i) => <span key={i} className="waiting__ring" style={{ animationDelay: `${i * 0.9}s` }} />)}
        <motion.span className="waiting__core" initial={{ scale: 0.6, rotate: -12 }} animate={{ scale: 1, rotate: 0 }} transition={springs.bouncy}>
          <Icon />
        </motion.span>
      </div>
      <h3 className="t-h2 waiting__title">{over ? "Время на оплату вышло" : "Ждём оплату"}</h3>
      <p className="waiting__text">
        {over
          ? "Ссылка больше не действует. Если деньги списались, заказ обновится сам."
          : fresh
            ? "Заказ ждёт оплаты. Аккаунт продавца закреплён за вами, пока идёт таймер."
            : "Оплатите в открывшемся окне и вернитесь сюда — экран обновится сам."}
      </p>
      {left !== null && !over && (
        <span className="waiting__timer t-num" aria-label={`Ссылка действует ещё ${formatCountdown(left)}`}>
          <span className="waiting__dot" />
          Ссылка действует ещё {formatCountdown(left)}
        </span>
      )}
      <div className="waiting__actions">
        {!over && (
          <GlassButton size="lg" block loading={busy === "pay"} disabled={busy === "cancel"} icon={fresh ? undefined : <ExternalLink />} onClick={pay}>
            {fresh ? `Оплатить ${formatMoney(order.price, order.currency)}` : "Открыть оплату ещё раз"}
          </GlassButton>
        )}
        <GlassButton variant="ghost" block loading={busy === "cancel"} disabled={busy === "pay"} onClick={cancel}>
          Отменить
        </GlassButton>
      </div>
    </div>
  );
}
