import { Check, ChevronDown } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";

type Props<T extends string> = {
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
};

export default function SortPicker<T extends string>({ value, options, onChange }: Props<T>) {
  const picker = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  const label = options.find(([key]) => key === value)?.[1];

  useLayoutEffect(() => {
    const root = picker.current;
    if (!open || !root) return;
    root.querySelector<HTMLButtonElement>(".is-selected")?.focus();
    const outside = (event: PointerEvent) => {
      if (!root.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open, label]);

  function close() {
    setOpen(false);
    picker.current?.querySelector("summary")?.focus({ preventScroll: true });
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLDetailsElement>) {
    const { key } = event;
    if (open && (key === "Escape" || key === "Tab")) {
      if (key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
      }
      close();
      return;
    }
    if (!open && key !== "ArrowDown" && key !== "ArrowUp") return;
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(key)) return;
    event.preventDefault();
    if (!open) return setOpen(true);
    const items = Array.from(event.currentTarget.querySelectorAll("button"));
    const index = items.findIndex(item => item === event.target);
    const next = key === "Home" ? 0 : key === "End" ? items.length - 1
      : (index + (key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  }

  if (!label) return null;
  return (
    <details ref={picker} className="catalog-sort-picker motion-reduce:[&_*]:!transition-none" open={open} onKeyDown={onKeyDown}
      onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
      <summary aria-haspopup="menu" aria-expanded={open} aria-label={`Сортировка: ${label}`}
        onClick={event => { event.preventDefault(); setOpen(!open); }}>
        <span>{label}</span><ChevronDown size={14} aria-hidden />
      </summary>
      <div className="catalog-sort-menu motion-reduce:!animate-none" role="menu" aria-label="Варианты сортировки">
        {options.map(([key, text]) => (
          <button key={key} type="button" role="menuitemradio" tabIndex={-1} aria-checked={key === value}
            className={key === value ? "is-selected" : ""} onClick={() => { close(); onChange(key); }}>
            <span>{text}</span>{key === value && <Check size={15} aria-hidden />}
          </button>
        ))}
      </div>
    </details>
  );
}
