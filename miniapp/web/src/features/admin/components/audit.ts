// Подписи действий журнала: коротко и по-русски.

import type { Tone } from "../../../lib/labels";

export type AuditGroup = "orders" | "sellers" | "accounts" | "apps" | "users" | "codes" | "payouts";

export const AUDIT_GROUPS: { id: AuditGroup; label: string }[] = [
  { id: "orders", label: "Заказы" },
  { id: "sellers", label: "Продавцы" },
  { id: "accounts", label: "Аккаунты" },
  { id: "apps", label: "Каталог" },
  { id: "users", label: "Люди" },
  { id: "codes", label: "Коды" },
  { id: "payouts", label: "Выводы" },
];

const LABELS: Record<string, string> = {
  "order.create": "Создал заказ",
  "order.cancel": "Отменил заказ",
  "order.expire": "Заказ не оплачен",
  "order.reveal": "Открыл данные для входа",
  "order.confirm": "Подтвердил установку",
  "order.autocomplete": "Заказ закрыт сам",
  "order.dispute": "Открыл спор",
  "order.refund": "Вернул деньги",
  "order.resolve": "Закрыл спор за продавцом",
  "payment.succeeded": "Оплата прошла",
  "seller.apply": "Подал заявку",
  "seller.approve": "Одобрил продавца",
  "seller.reject": "Отклонил заявку",
  "seller.suspend": "Остановил продажи",
  "seller.restore": "Вернул продажи",
  "account.add": "Добавил аккаунт",
  "account.login": "Вошёл в аккаунт",
  "account.password": "Сменил пароль аккаунта",
  "account.sync": "Обновил покупки",
  "account.enable": "Включил аккаунт",
  "account.disable": "Выключил аккаунт",
  "account.delete": "Удалил аккаунт",
  "account.app.sell": "Выставил на продажу",
  "account.app.stop": "Снял с продажи",
  "account_app.update": "Изменил продажу",
  "app.create": "Добавил приложение",
  "app.autoadd": "Приложение добавлено само",
  "app.update": "Изменил приложение",
  "app.hide": "Скрыл приложение",
  "app.show": "Показал приложение",
  "user.ban": "Заблокировал",
  "user.unban": "Разблокировал",
  "twofa.request": "Попросил код",
  "twofa.answer": "Отправил код",
  "payout.create": "Запросил вывод",
  "payout.cancel": "Отменил вывод",
  "payout.details": "Открыл реквизиты",
  "payout.take": "Взял выплату в работу",
  "payout.paid": "Отметил выплату",
  "payout.reject": "Отклонил вывод",
};

export function auditLabel(action: string): string {
  return LABELS[action] ?? action.replace(/[._]/g, " ");
}

export function auditGroup(action: string): AuditGroup | null {
  const head = action.split(/[._]/)[0];
  switch (head) {
    case "order":
    case "payment":
      return "orders";
    case "seller":
      return "sellers";
    case "account":
      return "accounts";
    case "app":
      return "apps";
    case "user":
      return "users";
    case "twofa":
      return "codes";
    case "payout":
      return "payouts";
    default:
      return null;
  }
}

export function auditTone(action: string): Tone {
  if (/(refund|ban$|reject|suspend|delete|dispute|hide)/.test(action)) return "danger";
  if (/(approve|restore|confirm|succeeded|unban|show|login|answer|create|add)/.test(action)) return "success";
  if (/(reveal|request|password|details)/.test(action)) return "warning";
  return "neutral";
}

const TARGET: Record<string, string> = { order: "Заказ", seller: "Продавец", account: "Аккаунт", app: "Приложение", user: "Пользователь", payout: "Выплата" };

/** «order:o_7f3k2a» → «Заказ o_7f3k2a». */
export function auditTarget(target: string): string {
  const [kind, id] = target.split(":");
  return id ? `${TARGET[kind] ?? kind} ${id}` : target;
}
