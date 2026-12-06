// Нижний шит: пружинное появление, перетаскивание вниз для закрытия, затемнение фона,
// Esc и Telegram BackButton закрывают. Рендерится в портал (body).
//
// <Sheet open={open} onClose={() => setOpen(false)} title="Оплата" footer={<GlassButton block>Оплатить</GlassButton>}>…</Sheet>

import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, m as motion, useDragControls } from "motion/react";
import { X } from "lucide-react";
import { haptic, useBackButton } from "../../lib/telegram";
import { springs } from "../../lib/motion";
import "./sheet.css";

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  /** Подзаголовок под title. */
  subtitle?: ReactNode;
  children: ReactNode;
  /** Липкий низ (кнопки действий) — всегда над безопасной зоной. */
  footer?: ReactNode;
  /** false — нельзя закрыть свайпом/фоном (например, идёт оплата). */
  dismissible?: boolean;
  /** Показать крестик в шапке. */
  closeButton?: boolean;
  /** Максимальная высота (CSS), по умолчанию 88% стабильной высоты окна. */
  maxHeight?: string;
}

export function Sheet({ open, onClose, title, subtitle, children, footer, dismissible = true, closeButton = true, maxHeight }: SheetProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const drag = useDragControls();

  useBackButton(open && dismissible ? onClose : null);

  // Последний onClose в ref: эффект фокуса не перезапускается при каждом
  // рендере родителя (иначе фокус уходил с полей внутри шторки).
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    restoreRef.current = document.activeElement as HTMLElement | null;
    const t = window.setTimeout(() => panelRef.current?.focus({ preventScroll: true }), 60);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && dismissible) onCloseRef.current();
    };
    document.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
      restoreRef.current?.focus?.({ preventScroll: true });
    };
  }, [open, dismissible]);

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="sheet-layer">
          <motion.div
            className="sheet-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: 0.2 } }}
            onClick={() => dismissible && onClose()}
          />
          <motion.div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={title ? titleId : undefined}
            tabIndex={-1}
            className="sheet glass glass--strong glass--float"
            data-refract="true"
            style={{ maxHeight: maxHeight ?? "calc(var(--vh-stable) * 0.88)" }}
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%", transition: { type: "spring", stiffness: 420, damping: 42 } }}
            transition={springs.sheet}
            drag={dismissible ? "y" : false}
            dragListener={false}
            dragControls={drag}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0.04, bottom: 0.9 }}
            onDragEnd={(_, info) => {
              if (info.offset.y > 110 || info.velocity.y > 650) {
                haptic.soft();
                onClose();
              }
            }}
          >
            <div className="sheet__grab" onPointerDown={(e) => dismissible && drag.start(e)}>
              <span className="sheet__handle" />
              {(title || closeButton) && (
                <div className="sheet__head">
                  <div className="sheet__titles">
                    {title && (
                      <h2 id={titleId} className="sheet__title t-h2">
                        {title}
                      </h2>
                    )}
                    {subtitle && <p className="sheet__subtitle">{subtitle}</p>}
                  </div>
                  {closeButton && dismissible && (
                    <button type="button" className="sheet__close" aria-label="Закрыть" onClick={onClose}>
                      <X />
                    </button>
                  )}
                </div>
              )}
            </div>
            <div className="sheet__body">{children}</div>
            {footer && <div className="sheet__footer">{footer}</div>}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
