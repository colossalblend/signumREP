// Статус заказа: цветная капсула с русским текстом. «Живые» статусы пульсируют точкой.
//
// <StatusPill status={order.status} />  <TonePill tone="success">Одобрен</TonePill>

import type { ReactNode } from "react";
import type { OrderStatus } from "../../api/types";
import { ORDER_STATUS, type Tone } from "../../lib/labels";
import "./badges.css";

export function TonePill({ tone = "neutral", live = false, icon, children, size = "md" }: { tone?: Tone; live?: boolean; icon?: ReactNode; children: ReactNode; size?: "sm" | "md" }) {
  return (
    <span className={`pill pill--${tone} pill--${size}`}>
      {icon ? <span className="pill__icon">{icon}</span> : <span className={`pill__dot ${live ? "is-live" : ""}`} />}
      {children}
    </span>
  );
}

export function StatusPill({ status, size = "md" }: { status: OrderStatus; size?: "sm" | "md" }) {
  const s = ORDER_STATUS[status];
  return (
    <TonePill tone={s.tone} live={s.live} size={size}>
      {s.label}
    </TonePill>
  );
}
