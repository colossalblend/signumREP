// Выбор банка для СБП: поиск по названию и прежним названиям (без учёта регистра и ё/е),
// сначала «Популярные» (первые 12 в порядке справочника), затем «Все банки» по алфавиту.

import { useMemo, useState } from "react";
import { m as motion } from "motion/react";
import { Check } from "lucide-react";
import type { SbpBank } from "../../../api/types";
import { EmptyState, Glass, Sheet } from "../../../components/ui";
import { haptic } from "../../../lib/telegram";
import { SearchField } from "../components/SearchField";
import { BankAvatar } from "./common";
import { bankMatches, normalizeSearch, POPULAR_BANKS } from "./validate";

const collator = new Intl.Collator("ru", { sensitivity: "base", numeric: true });

export function BankPicker({ open, onClose, banks, value, onSelect }: { open: boolean; onClose: () => void; banks: SbpBank[]; value: string | null; onSelect: (bank: SbpBank) => void }) {
  const [query, setQuery] = useState("");
  const q = normalizeSearch(query);

  const groups = useMemo(() => {
    if (q) return [{ title: "Найдено", items: banks.filter((b) => bankMatches(b, q)) }];
    const popular = banks.slice(0, POPULAR_BANKS);
    const all = [...banks].sort((a, b) => collator.compare(a.name, b.name));
    return [
      { title: "Популярные", items: popular },
      { title: "Все банки", items: all },
    ];
  }, [banks, q]);

  const pick = (b: SbpBank) => {
    haptic.select();
    onSelect(b);
    setQuery("");
    onClose();
  };

  const close = () => {
    setQuery("");
    onClose();
  };

  /** Совпало по прежнему названию — покажем его, чтобы было понятно, почему банк в выдаче. */
  const aliasHit = (b: SbpBank) => (q && !normalizeSearch(b.name).includes(q) ? b.aliases?.find((a) => normalizeSearch(a).includes(q)) : undefined);

  const found = groups.reduce((n, g) => n + g.items.length, 0);

  return (
    <Sheet open={open} onClose={close} title="Банк получателя" subtitle="Банки, которые принимают переводы по СБП" maxHeight="calc(var(--vh-stable) * 0.92)">
      <div className="pw-banks">
        <div className="pw-banks__search">
          <SearchField value={query} onChange={setQuery} placeholder="Название банка" label="Поиск банка" />
        </div>
        {found === 0 ? (
          <EmptyState compact art="search" title="Такого банка нет" text="Проверьте название. Если банка нет в списке, выведите деньги на карту." />
        ) : (
          groups.map((g) => (
            <section key={g.title} className="pw-banks__group" aria-label={g.title}>
              <h3 className="pw-banks__title">
                {g.title}
                {q && <span className="t-num"> · {g.items.length}</span>}
              </h3>
              <Glass className="list-group" radius="xl" refract={false}>
                {g.items.map((b) => {
                  const selected = b.id === value;
                  const alias = aliasHit(b);
                  return (
                    <button key={`${g.title}-${b.id}`} type="button" className={`pw-bank ${selected ? "is-selected" : ""}`} aria-pressed={selected} onClick={() => pick(b)}>
                      <BankAvatar name={b.name} />
                      <span className="pw-bank__body">
                        <span className="pw-bank__name">{b.name}</span>
                        {alias && <span className="pw-bank__alias">{alias}</span>}
                      </span>
                      {selected && (
                        <motion.span className="pw-bank__check" initial={{ scale: 0.4 }} animate={{ scale: 1 }}>
                          <Check />
                        </motion.span>
                      )}
                    </button>
                  );
                })}
              </Glass>
            </section>
          ))
        )}
      </div>
    </Sheet>
  );
}
