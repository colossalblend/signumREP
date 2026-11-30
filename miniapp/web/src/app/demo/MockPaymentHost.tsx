// Окно демо-оплаты: в мок-режиме заменяет страницу ЮKassa / окно Telegram Stars.

import { useState, useSyncExternalStore } from "react";
import { Lock } from "lucide-react";
import { AppIcon, GlassButton, Price, Sheet } from "../../components/ui";
import { currentMockPayment, subscribeMockPayment } from "../../lib/payments";

export function MockPaymentHost() {
  const req = useSyncExternalStore(subscribeMockPayment, currentMockPayment);
  const [busy, setBusy] = useState(false);
  const close = () => req?.resolve(false);
  const pay = () => {
    if (!req) return;
    setBusy(true);
    window.setTimeout(() => {
      setBusy(false);
      req.resolve(true);
    }, 800);
  };
  return (
    <Sheet
      open={!!req}
      onClose={close}
      dismissible={!busy}
      title={req?.currency === "XTR" ? "Оплата звёздами" : "Оплата картой"}
      footer={
        <>
          <GlassButton size="lg" block loading={busy} onClick={pay}>
            Оплатить
          </GlassButton>
          <GlassButton variant="ghost" block disabled={busy} onClick={close}>
            Отмена
          </GlassButton>
        </>
      }
    >
      {req && (
        <div className="mockpay">
          <span className="mockpay__bank">
            <Lock size={14} /> {req.currency === "XTR" ? "Telegram Stars" : "ЮKassa"} · демо
          </span>
          <AppIcon app={{ title: req.title, color: req.color ?? "#FF6A2B" }} size={64} />
          <div className="t-h3">{req.title}</div>
          <div className="t-sm t-muted">Продавец: {req.seller}</div>
          <Price amount={req.amount} currency={req.currency} size="xl" />
          <p className="mockpay__note">Это демо: деньги не списываются.</p>
        </div>
      )}
    </Sheet>
  );
}
