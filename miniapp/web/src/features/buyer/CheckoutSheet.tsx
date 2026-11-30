// ЗАГОТОВКА: шит оформления — сумма, продавец, iPhone, «Оплатить». Агент экранов заменит.
// Поток: PUT /me/device (если сменили) → POST /orders → openPayment() → экран заказа (там опрос статуса).

import { useEffect, useState, type CSSProperties } from "react";
import { useNavigate } from "react-router-dom";
import { api, errorMessage, newIdempotencyKey } from "../../api";
import type { AppDetail, BuyerDevice, Offer } from "../../api/types";
import { GlassButton, Price, SellerAvatar, Sheet, toast } from "../../components/ui";
import { formatMoney } from "../../lib/format";
import { openPayment } from "../../lib/payments";
import { storefrontLabel } from "../../lib/labels";
import { useMe } from "../../app/MeProvider";
import DevicePicker from "./DevicePicker";
import "../features.css";

export interface CheckoutSheetProps {
  open: boolean;
  onClose: () => void;
  app: AppDetail | null;
  offer: Offer | null;
}

export default function CheckoutSheet({ open, onClose, app, offer }: CheckoutSheetProps) {
  const { me, setMe } = useMe();
  const navigate = useNavigate();
  const [device, setDevice] = useState<BuyerDevice | null>(me?.device ?? null);
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState(newIdempotencyKey);

  useEffect(() => {
    if (open) {
      setDevice(me?.device ?? null);
      setKey(newIdempotencyKey());
    }
  }, [open, me?.device]);

  const pay = async () => {
    if (!offer || !device) return;
    setBusy(true);
    try {
      if (!me?.device || me.device.model !== device.model || me.device.ios !== device.ios) setMe(await api.updateDevice(device));
      const res = await api.orders.create({ offer_id: offer.id, device }, { idempotencyKey: key });
      const outcome = await openPayment(res);
      onClose();
      navigate(`/orders/${res.order.id}`);
      if (outcome === "failed") toast.error("Не удалось открыть оплату. Попробуйте из заказа");
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      dismissible={!busy}
      title="Оформление"
      subtitle={app?.title}
      footer={
        <GlassButton size="lg" block loading={busy} disabled={!device} onClick={pay}>
          {offer && me ? `Оплатить ${formatMoney(offer.price, me.currency)}` : "Оплатить"}
        </GlassButton>
      }
    >
      {offer && (
        <div className="stack" style={{ gap: 18 } as CSSProperties}>
          <div className="row-between">
            <div className="row">
              <SellerAvatar name={offer.seller.display_name} size={40} verified={offer.seller.verified} />
              <div>
                <div className="t-h3">{offer.seller.display_name}</div>
                <div className="t-xs t-faint">Аккаунт: {storefrontLabel(offer.storefront)}</div>
              </div>
            </div>
            <Price amount={offer.price} size="lg" />
          </div>
          <DevicePicker value={device} onChange={setDevice} minIos={app?.min_ios} />
        </div>
      )}
    </Sheet>
  );
}
