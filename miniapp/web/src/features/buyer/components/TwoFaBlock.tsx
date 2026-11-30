// «Код подтверждения»: «Получить код» → POST /orders/{id}/2fa, ожидание (опрос каждые 2,5 с) → код.
// Повторный запрос — не чаще раза в минуту, всего 5 на заказ.

import { useEffect, useState } from "react";
import { MessageSquareMore } from "lucide-react";
import { api, errorMessage, isApiError } from "../../../api";
import type { Order, TwoFaRequest } from "../../../api/types";
import { Glass, GlassButton, OtpCode, toast } from "../../../components/ui";
import { plural } from "../../../lib/format";
import { useInterval, useNow } from "../../../lib/useAsync";

const COOLDOWN = 60_000;

export function TwoFaBlock({ order, onOrder }: { order: Order; onOrder: (o: Order) => void }) {
  const [req, setReq] = useState<TwoFaRequest | null>(null);
  const [busy, setBusy] = useState(false);
  const [blockedUntil, setBlockedUntil] = useState(0);
  const now = useNow(1000);

  useEffect(() => {
    const ctrl = new AbortController();
    api.orders.getTwoFa(order.id, { signal: ctrl.signal }).then(setReq, () => undefined);
    return () => ctrl.abort();
  }, [order.id]);

  const waiting = req?.status === "waiting";
  useInterval(async () => {
    try {
      setReq(await api.orders.getTwoFa(order.id));
    } catch {
      /* следующий круг */
    }
  }, waiting ? 2500 : null);

  const lastAt = req ? new Date(req.created_at).getTime() : 0;
  const readyAt = Math.max(lastAt + COOLDOWN, blockedUntil);
  const wait = Math.max(0, Math.ceil((readyAt - now) / 1000));
  const left = order.twofa_requests_left;
  const codeAlive = req?.status === "answered" && !!req.code && new Date(req.expires_at).getTime() > now;

  const ask = async () => {
    setBusy(true);
    try {
      const next = await api.orders.requestTwoFa(order.id);
      setReq(next);
      onOrder({ ...order, twofa_requests_left: Math.max(0, left - 1) });
    } catch (e) {
      if (isApiError(e) && e.retryAfter) setBlockedUntil(Date.now() + e.retryAfter * 1000);
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const label = left === 0 ? "Коды закончились" : wait > 0 ? `Новый код через ${wait} с` : req ? "Получить новый код" : "Получить код";

  return (
    <Glass className="block twofa" radius="xl" refract={false}>
      <div className="block__head">
        <span className="block__icon block__icon--sun">
          <MessageSquareMore aria-hidden="true" />
        </span>
        <span className="block__titles">
          <h2 className="t-h3">Код подтверждения</h2>
          <span className="t-xs t-faint">Если App Store попросит код — продавец пришлёт его сюда</span>
        </span>
      </div>
      <OtpCode code={codeAlive ? req!.code! : null} waiting={waiting} expiresAt={codeAlive ? req!.expires_at : undefined} />
      <GlassButton variant={codeAlive ? "glass" : "primary"} block loading={busy} disabled={left === 0 || wait > 0 || waiting} onClick={ask}>
        {waiting ? "Ждём код от продавца" : label}
      </GlassButton>
      <p className="twofa__left t-xs t-faint t-num">
        {left > 0 ? `Можно попросить ещё ${left} ${plural(left, "раз", "раза", "раз")}` : "Если код всё ещё нужен — нажмите «Есть проблема»"}
      </p>
    </Glass>
  );
}
