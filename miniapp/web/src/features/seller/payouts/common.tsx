// Общие куски вывода средств: статусы, значки способов, марка платёжной системы, аватар банка.

import { Bitcoin, CreditCard, Smartphone } from "lucide-react";
import type { CryptoNetwork, PayoutMethod, PayoutStatus } from "../../../api/types";
import { TonePill } from "../../../components/ui";
import type { Tone } from "../../../lib/labels";
import { stableHue } from "../../../lib/format";
import { bankInitial, type CardBrand } from "./validate";
import "./payouts.css";

export const PAYOUT_STATUS: Record<PayoutStatus, { label: string; tone: Tone; live?: boolean }> = {
  pending: { label: "Ждёт", tone: "warning", live: true },
  processing: { label: "В работе", tone: "info", live: true },
  paid: { label: "Выплачено", tone: "success" },
  rejected: { label: "Отклонено", tone: "danger" },
  cancelled: { label: "Отменено", tone: "neutral" },
};

export const METHOD_LABEL: Record<PayoutMethod, string> = { card: "Карта", sbp: "СБП", crypto: "Крипта" };

export const NETWORK_LABEL: Record<CryptoNetwork, string> = { USDT_TRC20: "USDT TRC-20", USDT_TON: "USDT TON", TON: "TON", BTC: "BTC" };

export function PayoutStatusPill({ status, size = "sm" }: { status: PayoutStatus; size?: "sm" | "md" }) {
  const s = PAYOUT_STATUS[status];
  return (
    <TonePill tone={s.tone} live={s.live} size={size}>
      {s.label}
    </TonePill>
  );
}

export function MethodIcon({ method, size = 40 }: { method: PayoutMethod; size?: number }) {
  const Icon = method === "card" ? CreditCard : method === "sbp" ? Smartphone : Bitcoin;
  return (
    <span className={`pw-method pw-method--${method}`} style={{ width: size, height: size }} aria-hidden="true">
      <Icon />
    </span>
  );
}

/** Упрощённая марка платёжной системы — рисуем сами, без чужих логотипов. */
export function CardBrandMark({ brand }: { brand: CardBrand | null }) {
  if (!brand) return null;
  const title = { mir: "Мир", visa: "Visa", mastercard: "Mastercard", unionpay: "UnionPay" }[brand];
  return (
    <span className={`pw-brand pw-brand--${brand}`} role="img" aria-label={title}>
      {brand === "mastercard" ? (
        <svg viewBox="0 0 38 24" aria-hidden="true">
          <circle cx="14" cy="12" r="8" fill="#EB3B2F" />
          <circle cx="24" cy="12" r="8" fill="#F7A21B" fillOpacity="0.9" />
        </svg>
      ) : brand === "unionpay" ? (
        <svg viewBox="0 0 38 24" aria-hidden="true">
          <path d="M8 4h8l-4 16H4z" fill="#E21836" />
          <path d="M16 4h8l-4 16h-8z" fill="#00447C" />
          <path d="M24 4h9l-4 16h-9z" fill="#007B84" />
        </svg>
      ) : (
        <span className="pw-brand__text">{brand === "mir" ? "МИР" : "VISA"}</span>
      )}
    </span>
  );
}

export function BankAvatar({ name, size = 36 }: { name: string; size?: number }) {
  const hue = stableHue(name);
  return (
    <span className="pw-bank-avatar" style={{ width: size, height: size, ["--h" as string]: hue }} aria-hidden="true">
      {bankInitial(name)}
    </span>
  );
}
