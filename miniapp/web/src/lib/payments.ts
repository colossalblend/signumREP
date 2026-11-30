// Оплата заказа (ревизия 2 контракта):
//   payment_kind = "redirect"      → страница ЮKassa во внешнем браузере (openLink по белому списку);
//                                    вернувшись, клиент опрашивает GET /orders/{id} каждые 3 с;
//   payment_kind = "stars_invoice" → окно Telegram Stars (openInvoice).
// Редирект и статус окна — НЕ подтверждение: истину знает только сервер (Order.status).
//
// const res = await api.orders.create({ offer_id, device });
// const outcome = await openPayment(res);       // "opened" | "paid" | "cancelled" | "failed" | "pending"
// usePollOrder(order, setOrder);                // пока pending_payment — опрос каждые 3 с

import { useEffect, useRef } from "react";
import type { CreateOrderResponse, Currency, Order } from "../api/types";
import { openExternal, openInvoice } from "./telegram";
import { devMarkPaid } from "../api/client";

export type PaymentOutcome = "opened" | "paid" | "cancelled" | "failed" | "pending";

// ── Демо-оплата (мок): ссылки mock://… обрабатывает мок, а окно рисует MockPaymentHost ──

type MockPaymentHandler = (link: string) => Promise<PaymentOutcome>;
let mockHandler: MockPaymentHandler | null = null;

export function registerMockPaymentHandler(handler: MockPaymentHandler | null) {
  mockHandler = handler;
}

export interface MockPaymentRequest {
  title: string;
  /** Цвет иконки приложения. */
  color?: string;
  amount: number;
  currency: Currency;
  seller: string;
  resolve: (approved: boolean) => void;
}

let pending: MockPaymentRequest | null = null;
const listeners = new Set<() => void>();

/** Показать окно демо-оплаты и дождаться «Оплатить» / «Отмена». */
export function askMockPayment(req: Omit<MockPaymentRequest, "resolve">): Promise<boolean> {
  return new Promise((resolve) => {
    pending?.resolve(false);
    pending = {
      ...req,
      resolve: (ok) => {
        pending = null;
        listeners.forEach((l) => l());
        resolve(ok);
      },
    };
    listeners.forEach((l) => l());
  });
}

export function subscribeMockPayment(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function currentMockPayment(): MockPaymentRequest | null {
  return pending;
}

// ── Публичный API ──

export async function openPayment(res: Pick<CreateOrderResponse, "order" | "payment_kind" | "payment_url">): Promise<PaymentOutcome> {
  const url = res.payment_url;
  if (url.startsWith("mock://")) return mockHandler ? mockHandler(url) : "failed";
  if (url.startsWith("dev://")) {
    // Dev-сервер: ссылку не открываем, «оплачиваем» напрямую; опрос заказа увидит paid.
    try {
      await devMarkPaid(res.order.id);
      return "opened";
    } catch {
      return "failed";
    }
  }
  if (res.payment_kind === "stars_invoice") return openInvoice(url);
  return openExternal(url) ? "opened" : "failed";
}

/**
 * Пока заказ в pending_payment — опрашивает его каждые `every` мс и сразу при возврате
 * в приложение (visibilitychange). fetchOrder обычно: (id) => api.orders.get(id).
 */
export function usePollOrder(
  order: Pick<Order, "id" | "status"> | null | undefined,
  fetchOrder: (id: string) => Promise<Order>,
  onUpdate: (order: Order) => void,
  every = 3000,
) {
  const cb = useRef(onUpdate);
  cb.current = onUpdate;
  const fetchRef = useRef(fetchOrder);
  fetchRef.current = fetchOrder;
  const id = order?.id;
  const active = order?.status === "pending_payment";
  useEffect(() => {
    if (!id || !active) return;
    let stopped = false;
    const tick = async () => {
      try {
        const next = await fetchRef.current(id);
        if (!stopped) cb.current(next);
      } catch {
        /* сеть моргнула — попробуем в следующий раз */
      }
    };
    const timer = window.setInterval(tick, every);
    const onVis = () => document.visibilityState === "visible" && void tick();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [id, active, every]);
}
