// Компактная сортировка каталога: стеклянная кнопка рядом с поиском, по нажатию — меню.

import { useEffect, useId, useRef, useState } from "react";
import { AnimatePresence, m as motion } from "motion/react";
import { ArrowDownUp, Check } from "lucide-react";
import type { CatalogSortId } from "../../../api/client";
import { haptic } from "../../../lib/telegram";
import { springs } from "../../../lib/motion";

export const SORT_OPTIONS: { id: CatalogSortId; label: string; short: string }[] = [
  { id: "popular", label: "Популярные", short: "" },
  { id: "price_asc", label: "Дешевле", short: "Дешевле" },
  { id: "price_desc", label: "Дороже", short: "Дороже" },
  { id: "rating", label: "По рейтингу", short: "Рейтинг" },
];

export function SortMenu({ value, onChange }: { value: CatalogSortId; onChange: (v: CatalogSortId) => void }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const current = SORT_OPTIONS.find((o) => o.id === value) ?? SORT_OPTIONS[0];

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="sort" ref={wrap}>
      <motion.button
        type="button"
        className={`sort__btn glass glass--soft ${value !== "popular" ? "is-set" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={`Сортировка: ${current.label}`}
        whileTap={{ scale: 0.94 }}
        transition={springs.press}
        onClick={() => {
          haptic.tap();
          setOpen((v) => !v);
        }}
      >
        <ArrowDownUp aria-hidden="true" />
        <AnimatePresence initial={false}>
          {value !== "popular" && (
            <motion.span key={current.id} className="sort__label" initial={{ opacity: 0, width: 0 }} animate={{ opacity: 1, width: "auto" }} exit={{ opacity: 0, width: 0 }} transition={springs.snappy}>
              {current.short}
            </motion.span>
          )}
        </AnimatePresence>
      </motion.button>
      <AnimatePresence>
        {open && (
          <motion.div
            id={menuId}
            role="menu"
            className="sort__menu glass glass--strong"
            initial={{ opacity: 0, scale: 0.9, y: -6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: -4, transition: { duration: 0.12 } }}
            transition={springs.snappy}
            style={{ transformOrigin: "100% 0%" }}
          >
            {SORT_OPTIONS.map((o, i) => (
              <motion.button
                key={o.id}
                type="button"
                role="menuitemradio"
                aria-checked={o.id === value}
                className={`sort__item ${o.id === value ? "is-active" : ""}`}
                initial={{ opacity: 0, x: 8 }}
                animate={{ opacity: 1, x: 0, transition: { ...springs.gentle, delay: i * 0.03 } }}
                onClick={() => {
                  haptic.select();
                  onChange(o.id);
                  setOpen(false);
                }}
              >
                <span>{o.label}</span>
                {o.id === value && <Check aria-hidden="true" />}
              </motion.button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
