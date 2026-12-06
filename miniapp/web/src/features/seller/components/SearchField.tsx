// Стеклянная строка поиска с кнопкой очистки.

import { Search, X } from "lucide-react";
import { AnimatePresence, m as motion } from "motion/react";
import { Glass } from "../../../components/ui";
import "./seller.css";

export function SearchField({ value, onChange, placeholder = "Поиск", label = "Поиск" }: { value: string; onChange: (v: string) => void; placeholder?: string; label?: string }) {
  return (
    <Glass className="sp-search" radius="pill" refract={false}>
      <Search aria-hidden="true" />
      <input type="search" enterKeyHint="search" aria-label={label} placeholder={placeholder} value={value} maxLength={64} autoComplete="off" onChange={(e) => onChange(e.target.value)} />
      <AnimatePresence>
        {value && (
          <motion.button type="button" className="sp-search__clear" aria-label="Очистить" initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.5, opacity: 0 }} onClick={() => onChange("")}>
            <X />
          </motion.button>
        )}
      </AnimatePresence>
    </Glass>
  );
}
