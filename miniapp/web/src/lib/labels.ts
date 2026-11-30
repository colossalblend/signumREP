// Русские подписи для перечислений из api/types.ts.

import type { Category, OrderStatus, SellerStatus, TwoFaStatus, Role } from "../api/types";

export type Tone = "accent" | "success" | "warning" | "danger" | "info" | "neutral";

export const ORDER_STATUS: Record<OrderStatus, { label: string; tone: Tone; live?: boolean; hint: string }> = {
  pending_payment: { label: "Ждёт оплаты", tone: "warning", live: true, hint: "Счёт открыт 30 минут" },
  paid: { label: "Оплачен", tone: "accent", live: true, hint: "Данные Apple ID готовы к раскрытию" },
  delivered: { label: "Данные выданы", tone: "info", live: true, hint: "Установите и подтвердите" },
  completed: { label: "Завершён", tone: "success", hint: "Установка подтверждена" },
  disputed: { label: "Спор", tone: "danger", live: true, hint: "Разбирается администратор" },
  refunded: { label: "Возврат", tone: "neutral", hint: "Stars возвращены" },
  expired: { label: "Истёк", tone: "neutral", hint: "Счёт не был оплачен" },
};

export const SELLER_STATUS: Record<SellerStatus, { label: string; tone: Tone }> = {
  none: { label: "Не продавец", tone: "neutral" },
  pending: { label: "На проверке", tone: "warning" },
  approved: { label: "Одобрен", tone: "success" },
  rejected: { label: "Отклонён", tone: "danger" },
  suspended: { label: "Приостановлен", tone: "danger" },
};

export const TWOFA_STATUS: Record<TwoFaStatus, { label: string; tone: Tone }> = {
  waiting: { label: "Ждём продавца", tone: "warning" },
  answered: { label: "Код получен", tone: "success" },
  expired: { label: "Истёк", tone: "neutral" },
};

export const CATEGORIES: { id: Category; label: string }[] = [
  { id: "social", label: "Соцсети" },
  { id: "messenger", label: "Мессенджеры" },
  { id: "finance", label: "Финансы" },
  { id: "media", label: "Медиа" },
  { id: "utilities", label: "Утилиты" },
  { id: "games", label: "Игры" },
];

export function categoryLabel(id: Category | "all"): string {
  if (id === "all") return "Все";
  return CATEGORIES.find((c) => c.id === id)?.label ?? id;
}

export const ROLE_LABEL: Record<Role, string> = {
  buyer: "Покупатель",
  seller: "Продавец",
  admin: "Администратор",
};

export const SORTS = [
  { id: "popular", label: "Популярные" },
  { id: "price_asc", label: "Дешевле" },
  { id: "price_desc", label: "Дороже" },
  { id: "rating", label: "Рейтинг" },
] as const;
export type CatalogSort = (typeof SORTS)[number]["id"];

/** Названия витрин Apple ID (без флагов-эмодзи). */
export const STOREFRONTS: Record<string, string> = {
  RU: "Россия",
  US: "США",
  TR: "Турция",
  KZ: "Казахстан",
  AM: "Армения",
  GE: "Грузия",
  AE: "ОАЭ",
};

export function storefrontLabel(code: string): string {
  return STOREFRONTS[code.toUpperCase()] ?? code.toUpperCase();
}
