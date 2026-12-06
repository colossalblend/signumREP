// Тосты: стеклянные, складываются «стопкой» сверху, смахиваются вверх.
// <Toaster /> смонтирован один раз в оболочке приложения; вызывать можно откуда угодно:
//
// toast.success("Код скопирован");  toast.error(errorMessage(e));  toast("Готово", { description: "…" });

import { useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { AnimatePresence, m as motion } from "motion/react";
import { AlertTriangle, Check, Info } from "lucide-react";
import { haptic } from "../../lib/telegram";
import { springs } from "../../lib/motion";
import "./toast.css";

export type ToastKind = "success" | "error" | "info";

export interface ToastOptions {
  description?: ReactNode;
  /** мс; по умолчанию 3200 (ошибки — 4500). */
  duration?: number;
  /** Без вибро-отклика. */
  silent?: boolean;
}

interface ToastItem extends ToastOptions {
  id: number;
  kind: ToastKind;
  title: ReactNode;
}

let items: ToastItem[] = [];
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function dismiss(id?: number) {
  items = id === undefined ? [] : items.filter((t) => t.id !== id);
  emit();
}

function push(kind: ToastKind, title: ReactNode, opts: ToastOptions = {}): number {
  const id = ++seq;
  const duration = opts.duration ?? (kind === "error" ? 4500 : 3200);
  items = [{ id, kind, title, ...opts }, ...items].slice(0, 4);
  emit();
  if (!opts.silent) {
    if (kind === "success") haptic.success();
    else if (kind === "error") haptic.error();
    else haptic.tap();
  }
  window.setTimeout(() => dismiss(id), duration);
  return id;
}

type ToastFn = ((title: ReactNode, opts?: ToastOptions) => number) & {
  success: (title: ReactNode, opts?: ToastOptions) => number;
  error: (title: ReactNode, opts?: ToastOptions) => number;
  info: (title: ReactNode, opts?: ToastOptions) => number;
  dismiss: (id?: number) => void;
};

export const toast: ToastFn = Object.assign((title: ReactNode, opts?: ToastOptions) => push("info", title, opts), {
  success: (title: ReactNode, opts?: ToastOptions) => push("success", title, opts),
  error: (title: ReactNode, opts?: ToastOptions) => push("error", title, opts),
  info: (title: ReactNode, opts?: ToastOptions) => push("info", title, opts),
  dismiss,
});

const ICONS = { success: Check, error: AlertTriangle, info: Info } as const;

export function Toaster() {
  const list = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => items,
  );
  return (
    <div className="toaster" aria-live="polite" aria-relevant="additions">
      <AnimatePresence initial={false}>
        {list.slice(0, 3).map((t, i) => {
          const Icon = ICONS[t.kind];
          return (
            <motion.div
              key={t.id}
              layout
              className={`toast glass glass--strong glass--float toast--${t.kind}`}
              data-refract="true"
              role={t.kind === "error" ? "alert" : "status"}
              style={{ zIndex: 10 - i, "--glass-radius": "var(--r-lg)" } as CSSProperties}
              initial={{ opacity: 0, y: -40, scale: 0.9 }}
              animate={{ opacity: i === 0 ? 1 : 0.85 - i * 0.2, y: i * 9, scale: 1 - i * 0.05 }}
              exit={{ opacity: 0, y: -30, scale: 0.92, transition: { duration: 0.18 } }}
              transition={springs.bouncy}
              drag="y"
              dragConstraints={{ top: 0, bottom: 0 }}
              dragElastic={{ top: 0.7, bottom: 0.1 }}
              onDragEnd={(_, info) => {
                if (info.offset.y < -24 || info.velocity.y < -300) dismiss(t.id);
              }}
              onClick={() => dismiss(t.id)}
            >
              <span className="toast__icon">
                <Icon />
              </span>
              <span className="toast__body">
                <span className="toast__title">{t.title}</span>
                {t.description && <span className="toast__desc">{t.description}</span>}
              </span>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
