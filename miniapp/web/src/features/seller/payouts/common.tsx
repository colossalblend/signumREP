// Общие куски вывода средств: статусы, значки способов, марка платёжной системы, аватар банка.

import { Bitcoin, CreditCard } from "lucide-react";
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

/**
 * Официальный знак СБП (НСПК, sbp.nspk.ru) — государственный символ, не объект
 * авторского права (ст. 1259 ГК РФ). Только пиктограмма, без словесной части —
 * для маленькой иконки способа оплаты.
 */
function SbpMark() {
  return (
    <svg viewBox="0 0 98 120" aria-hidden="true">
      <path d="M0 26.12l14.532 25.975v15.844L.017 93.863 0 26.12z" fill="#5B57A2" />
      <path d="M55.797 42.643l13.617-8.346 27.868-.026-41.485 25.414V42.643z" fill="#D90751" />
      <path d="M55.72 25.967l.077 34.39-14.566-8.95V0l14.49 25.967z" fill="#FAB718" />
      <path d="M97.282 34.271l-27.869.026-13.693-8.33L41.231 0l56.05 34.271z" fill="#ED6F26" />
      <path d="M55.797 94.007V77.322l-14.566-8.78.008 51.458 14.558-25.993z" fill="#63B22F" />
      <path d="M69.38 85.737L14.531 52.095 0 26.12l97.223 59.583-27.844.034z" fill="#1487C9" />
      <path d="M41.24 120l14.556-25.993 13.583-8.27 27.843-.034L41.24 120z" fill="#017F36" />
      <path d="M.017 93.863l41.333-25.32-13.896-8.526-12.922 7.922L.017 93.863z" fill="#984995" />
    </svg>
  );
}

export function MethodIcon({ method, size = 40 }: { method: PayoutMethod; size?: number }) {
  if (method === "sbp") {
    return (
      <span className="pw-method pw-method--sbp" style={{ width: size, height: size }} aria-hidden="true">
        <SbpMark />
      </span>
    );
  }
  const Icon = method === "card" ? CreditCard : Bitcoin;
  return (
    <span className={`pw-method pw-method--${method}`} style={{ width: size, height: size }} aria-hidden="true">
      <Icon />
    </span>
  );
}

/**
 * Марка платёжной системы. «Мир» — официальный логотип НСПК (sbp.nspk.ru, тот же
 * государственный знак, не объект авторского права). Mastercard/UnionPay рисуем
 * сами — без чужих логотипов этих систем.
 */
function MirMark() {
  return (
    <svg viewBox="0 0 400 120" aria-hidden="true">
      <defs>
        <linearGradient id="mir-grad" x1="370" x2="290" gradientUnits="userSpaceOnUse">
          <stop stopColor="#1F5CD7" />
          <stop stopColor="#02AEFF" offset="1" />
        </linearGradient>
      </defs>
      <path
        d="m31 13h33c3 0 12-1 16 13 3 9 7 23 13 44h2c6-22 11-37 13-44 4-14 14-13 18-13h31v96h-32v-57h-2l-17 57h-24l-17-57h-3v57h-31m139-96h32v57h3l21-47c4-9 13-10 13-10h30v96h-32v-57h-2l-21 47c-4 9-14 10-14 10h-30m142-29v29h-30v-50h98c-4 12-18 21-34 21"
        fill="#0f754e"
      />
      <path d="m382 53c4-18-8-40-34-40h-68c2 21 20 40 39 40" fill="url(#mir-grad)" />
    </svg>
  );
}

export function CardBrandMark({ brand }: { brand: CardBrand | null }) {
  if (!brand) return null;
  const title = { mir: "Мир", visa: "Visa", mastercard: "Mastercard", unionpay: "UnionPay" }[brand];
  return (
    <span className={`pw-brand pw-brand--${brand}`} role="img" aria-label={title}>
      {brand === "mir" ? (
        <MirMark />
      ) : brand === "mastercard" ? (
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
        <span className="pw-brand__text">VISA</span>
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
