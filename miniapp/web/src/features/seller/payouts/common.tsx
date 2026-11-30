// Общие куски вывода средств: статусы, значки способов, марка платёжной системы, аватар банка.

import { CreditCard } from "lucide-react";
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

/**
 * Угадывает сеть крипты по сохранённому лейблу вида «USDT TRC-20 · TQ3h…x9F2» —
 * SavedPayoutDestination хранит только готовую строку, без отдельного поля сети.
 */
export function guessNetwork(label: string): CryptoNetwork | undefined {
  const entries = Object.entries(NETWORK_LABEL) as [CryptoNetwork, string][];
  return entries.find(([, text]) => label.startsWith(text))?.[0];
}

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

/**
 * TON (Toncoin) — упрощённая версия официального символа (Wikimedia Commons,
 * File:TON logo (2025).png), отмеченного как общественное достояние: простая
 * геометрическая форма (ст. 1259 ГК РФ эквивалент — ниже порога оригинальности).
 */
function TonMark() {
  return (
    <svg viewBox="0 0 56 56" aria-hidden="true">
      <circle cx="28" cy="28" r="28" fill="#0098EA" />
      <path d="M16 18h24M16 18L28 43M40 18L28 43M28 18V43" stroke="#fff" strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </svg>
  );
}

/** Bitcoin — логотип выпущен Сатоши Накамото в общественное достояние, можно использовать свободно. */
function BtcMark() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <g fill="none" fillRule="evenodd">
        <circle cx="16" cy="16" r="16" fill="#F7931A" />
        <path
          fill="#FFF"
          fillRule="nonzero"
          d="M23.189 14.02c.314-2.096-1.283-3.223-3.465-3.975l.708-2.84-1.728-.43-.69 2.765c-.454-.114-.92-.22-1.385-.326l.695-2.783L15.596 6l-.708 2.839c-.376-.086-.746-.17-1.104-.26l.002-.009-2.384-.595-.46 1.846s1.283.294 1.256.312c.7.175.826.638.805 1.006l-.806 3.235c.048.012.11.03.18.057l-.183-.045-1.13 4.532c-.086.212-.303.531-.793.41.018.025-1.256-.313-1.256-.313l-.858 1.978 2.25.561c.418.105.828.215 1.231.318l-.715 2.872 1.727.43.708-2.84c.472.127.93.245 1.378.357l-.706 2.828 1.728.43.715-2.866c2.948.558 5.164.333 6.097-2.333.752-2.146-.037-3.385-1.588-4.192 1.13-.26 1.98-1.003 2.207-2.538zm-3.95 5.538c-.533 2.147-4.148.986-5.32.695l.95-3.805c1.172.293 4.929.872 4.37 3.11zm.535-5.569c-.487 1.953-3.495.96-4.47.717l.86-3.45c.975.243 4.118.696 3.61 2.733z"
        />
      </g>
    </svg>
  );
}

/**
 * USDT (Tether) — у Tether зарегистрированный товарный знак и собственные
 * условия использования (tether.io/media), поэтому рисуем собственную версию
 * круга-кольца вместо копирования защищённого логотипа.
 */
function UsdtMark() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="16" fill="#26A17B" />
      <path
        fill="#FFF"
        d="M17.922 17.383v-.002c-.11.008-.677.042-1.942.042-1.01 0-1.721-.03-1.971-.042v.003c-3.888-.171-6.79-.848-6.79-1.658 0-.809 2.902-1.486 6.79-1.66v2.644c.254.018.982.061 1.988.061 1.207 0 1.812-.05 1.925-.06v-2.643c3.88.173 6.775.85 6.775 1.658 0 .81-2.895 1.485-6.775 1.657m0-3.59v-2.366h5.414V7.819H8.595v3.608h5.414v2.365c-4.4.202-7.709 1.074-7.709 2.118 0 1.044 3.309 1.915 7.709 2.118v7.582h3.913v-7.584c4.393-.202 7.694-1.073 7.694-2.116 0-1.043-3.301-1.914-7.694-2.117"
      />
    </svg>
  );
}

/** Иконка сети/монеты для вывода в крипте: TRC-20 и TON-сеть различаются подложкой монеты назначения. */
function CryptoNetworkMark({ network }: { network: CryptoNetwork }) {
  if (network === "BTC") return <BtcMark />;
  if (network === "TON") return <TonMark />;
  return <UsdtMark />;
}

export function MethodIcon({ method, size = 40, network }: { method: PayoutMethod; size?: number; network?: CryptoNetwork }) {
  if (method === "sbp") {
    return (
      <span className="pw-method pw-method--sbp" style={{ width: size, height: size }} aria-hidden="true">
        <SbpMark />
      </span>
    );
  }
  if (method === "crypto") {
    return (
      <span className={`pw-method pw-method--crypto${network ? ` pw-method--crypto-${network.toLowerCase()}` : ""}`} style={{ width: size, height: size }} aria-hidden="true">
        <CryptoNetworkMark network={network ?? "USDT_TRC20"} />
      </span>
    );
  }
  return (
    <span className="pw-method pw-method--card" style={{ width: size, height: size }} aria-hidden="true">
      <CreditCard />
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

/** Вывод принимаем только на карты «Мир» — другие платёжные системы не поддерживаем. */
export function CardBrandMark({ brand }: { brand: CardBrand | null }) {
  if (!brand) return null;
  return (
    <span className="pw-brand pw-brand--mir" role="img" aria-label="Мир">
      <MirMark />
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
