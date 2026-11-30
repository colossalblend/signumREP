// Проверка и форматирование реквизитов для вывода на клиенте (и в демо-режиме).
// Сервер проверяет всё заново (включая контрольные суммы крипто-адресов) — здесь только
// быстрые подсказки, чтобы человек увидел ошибку до отправки.

import type { CryptoNetwork, SbpBank } from "../../../api/types";

export const digitsOnly = (s: string) => s.replace(/\D+/g, "");

// ───────────── Карта ─────────────

/** Алгоритм Луна. */
export function luhnOk(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false;
  let sum = 0;
  let dbl = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (dbl) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

export type CardBrand = "mir" | "visa" | "mastercard" | "unionpay";

export const CARD_BRAND_LABEL: Record<CardBrand, string> = { mir: "Мир", visa: "Visa", mastercard: "Mastercard", unionpay: "UnionPay" };

/** Платёжная система по первым цифрам (BIN). */
export function cardBrand(digits: string): CardBrand | null {
  const d = digitsOnly(digits);
  if (d.length < 1) return null;
  const n4 = Number(d.slice(0, 4).padEnd(4, "0"));
  const n2 = Number(d.slice(0, 2));
  if (d.length >= 4 && n4 >= 2200 && n4 <= 2204) return "mir";
  if (d.length >= 4 && n4 >= 2221 && n4 <= 2720) return "mastercard";
  if (d.length >= 2 && n2 >= 51 && n2 <= 55) return "mastercard";
  if (d.length >= 2 && n2 === 62) return "unionpay";
  if (d[0] === "4") return "visa";
  return null;
}

export const CARD_MAX_DIGITS = 19;

/** «2200123412341234» → «2200 1234 1234 1234» (группы по 4, до 19 цифр). */
export function formatCardNumber(raw: string): string {
  const d = digitsOnly(raw).slice(0, CARD_MAX_DIGITS);
  return d.replace(/(\d{4})(?=\d)/g, "$1 ");
}

/** Ошибка номера карты или null. */
export function cardError(raw: string): string | null {
  const d = digitsOnly(raw);
  if (!d) return "Введите номер карты";
  if (d.length < 16 || d.length > 19) return "В номере карты 16–19 цифр";
  if (!luhnOk(d)) return "Похоже, в номере опечатка";
  return null;
}

export function holderError(raw: string): string | null {
  const v = raw.trim();
  if (v.length > 60) return "Не больше 60 символов";
  return null;
}

export const maskCard = (digits: string) => `•••• ${digitsOnly(digits).slice(-4)}`;

// ───────────── Телефон (СБП) ─────────────

/** Национальная часть номера РФ (10 цифр) из любого ввода: «+7 (916) 123-45-67», «89161234567», «9161234567». */
export function phoneNational(raw: string): string {
  const trimmed = raw.trim();
  let d = digitsOnly(trimmed);
  if (trimmed.startsWith("+7")) d = d.slice(1);
  else if (d.length === 11 && (d[0] === "7" || d[0] === "8")) d = d.slice(1);
  return d.slice(0, 10);
}

/** Маска по мере ввода: «916» → «+7 (916», «9161234567» → «+7 (916) 123-45-67». */
export function formatPhoneNational(national: string): string {
  const d = national.slice(0, 10);
  if (!d) return "";
  let s = "+7 (" + d.slice(0, 3);
  if (d.length > 3) s += ") " + d.slice(3, 6);
  if (d.length > 6) s += "-" + d.slice(6, 8);
  if (d.length > 8) s += "-" + d.slice(8, 10);
  return s;
}

/** «+79161234567» → «+7 (916) 123-45-67». */
export const formatPhone = (raw: string) => formatPhoneNational(phoneNational(raw));

/** Нормализация в +7XXXXXXXXXX или null. */
export function normalizePhone(raw: string): string | null {
  const n = phoneNational(raw);
  return /^[3-9]\d{9}$/.test(n) ? "+7" + n : null;
}

export function phoneError(raw: string): string | null {
  const n = phoneNational(raw);
  if (!n) return "Введите номер телефона";
  if (n.length < 10) return "Номер неполный";
  if (!normalizePhone(raw)) return "Проверьте номер";
  return null;
}

/** «+79161234567» → «+7 ••• ••-45-67». */
export function maskPhone(e164: string): string {
  const n = phoneNational(e164);
  return `+7 ••• ••-${n.slice(6, 8)}-${n.slice(8, 10)}`;
}

export function recipientError(raw: string): string | null {
  const v = raw.trim().replace(/\s+/g, " ");
  if (!v) return "Укажите имя получателя";
  if (v.length < 2) return "Слишком коротко";
  if (v.length > 80) return "Не больше 80 символов";
  if (/[0-9<>{}]/.test(v)) return "Только буквы";
  return null;
}

// ───────────── Банки СБП ─────────────

/** Нижний регистр, ё → е, без кавычек, дефисов и лишних пробелов — для поиска. */
export function normalizeSearch(s: string): string {
  return s
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[«»"'()\-–—.,]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function bankMatches(bank: SbpBank, query: string): boolean {
  const q = normalizeSearch(query);
  if (!q) return true;
  const hay = [bank.name, ...(bank.aliases ?? [])].map(normalizeSearch);
  const compact = q.replace(/ /g, "");
  return hay.some((h) => h.includes(q) || h.replace(/ /g, "").includes(compact));
}

/** Буква для аватара банка: без «Банк», «АКБ», «КБ» в начале. */
export function bankInitial(name: string): string {
  const clean = name.replace(/^(акб|кб|ао|пао|ооо|банк)\s+/i, "").replace(/^[«"(]+/, "");
  return (Array.from(clean.trim())[0] ?? "Б").toUpperCase();
}

export const POPULAR_BANKS = 12;

// ───────────── Крипта ─────────────

const BASE58 = "[1-9A-HJ-NP-Za-km-z]";
const RE: Record<CryptoNetwork, RegExp[]> = {
  USDT_TRC20: [new RegExp(`^T${BASE58}{33}$`)],
  USDT_TON: [/^[A-Za-z0-9_-]{48}$/, /^0:[0-9a-fA-F]{64}$/],
  TON: [/^[A-Za-z0-9_-]{48}$/, /^0:[0-9a-fA-F]{64}$/],
  BTC: [/^(bc1|BC1)[ac-hj-np-z02-9AC-HJ-NP-Z02-9]{11,71}$/, new RegExp(`^[13]${BASE58}{25,34}$`)],
};

export const isTonNetwork = (n: CryptoNetwork) => n === "TON" || n === "USDT_TON";

export function cryptoAddressError(network: CryptoNetwork, raw: string): string | null {
  const v = raw.trim();
  if (!v) return "Вставьте адрес кошелька";
  if (/\s/.test(v)) return "В адресе не должно быть пробелов";
  if (network === "BTC" && /^bc1/i.test(v) && v !== v.toLowerCase() && v !== v.toUpperCase()) return "Похоже, адрес скопирован не полностью";
  if (RE[network].some((re) => re.test(v))) return null;
  switch (network) {
    case "USDT_TRC20":
      return v.startsWith("T") ? "Адрес Tron — 34 символа" : "Адрес в сети Tron начинается с T";
    case "BTC":
      return "Адрес биткоина начинается с bc1, 1 или 3";
    default:
      return v.startsWith("T") ? "Это адрес сети Tron, а выбрана сеть TON" : "Адрес TON — 48 символов";
  }
}

export function memoError(raw: string): string | null {
  return raw.trim().length > 120 ? "Не больше 120 символов" : null;
}

/** «TQ3hR1…x9F2». */
export function shortAddress(addr: string): string {
  const v = addr.trim();
  return v.length <= 12 ? v : `${v.slice(0, 4)}…${v.slice(-4)}`;
}

// ───────────── Сумма ─────────────

export function amountError(amount: number | null, min: number, available: number, money: (n: number) => string): string | null {
  if (amount === null || !Number.isFinite(amount) || amount <= 0) return "Введите сумму";
  if (!Number.isInteger(amount)) return "Только целая сумма";
  if (amount < min) return `Минимум ${money(min)}`;
  if (amount > available) return `Доступно только ${money(available)}`;
  return null;
}
