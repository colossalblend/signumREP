// Подтверждение действия в стеклянном шите, по желанию — с комментарием.
// <ConfirmSheet open title="Удалить аккаунт?" text="…" confirmLabel="Удалить" tone="danger" onConfirm={async (note) => …} onClose={…} />

import { useEffect, useState, type ReactNode } from "react";
import { GlassButton, Sheet, TextArea } from "../../../components/ui";
import "./seller.css";

export interface NoteConfig {
  label: string;
  placeholder?: string;
  /** Минимум символов (0 — необязательно). */
  min?: number;
  max?: number;
  hint?: string;
}

export interface ConfirmSheetProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  text?: ReactNode;
  children?: ReactNode;
  confirmLabel: string;
  tone?: "danger" | "primary" | "success";
  note?: NoteConfig;
  /** Вернуть true — закрыть шит. */
  onConfirm: (note: string) => Promise<boolean | void> | boolean | void;
}

export function ConfirmSheet({ open, onClose, title, text, children, confirmLabel, tone = "danger", note, onConfirm }: ConfirmSheetProps) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (open) {
      setValue("");
      setTouched(false);
      setBusy(false);
    }
  }, [open]);

  const min = note?.min ?? 0;
  const max = note?.max ?? 500;
  const len = value.trim().length;
  const invalid = !!note && (len < min || value.length > max);
  const err = touched && invalid ? (len < min ? (min <= 1 ? "Напишите пару слов" : `Хотя бы ${min} символа`) : `Не больше ${max} символов`) : undefined;

  const submit = async () => {
    setTouched(true);
    if (invalid) return;
    setBusy(true);
    try {
      const res = await onConfirm(value.trim());
      if (res !== false) onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      dismissible={!busy}
      title={title}
      footer={
        <div className="sp-sheet-actions">
          <GlassButton variant="glass" size="lg" onClick={onClose} disabled={busy}>
            Отмена
          </GlassButton>
          <GlassButton variant={tone} size="lg" block loading={busy} onClick={submit} haptic="heavy">
            {confirmLabel}
          </GlassButton>
        </div>
      }
    >
      <div className="stack sp-confirm">
        {text && <p className="sp-confirm__text">{text}</p>}
        {children}
        {note && (
          <TextArea
            label={note.label}
            placeholder={note.placeholder}
            maxLength={max}
            rows={3}
            value={value}
            hint={note.hint}
            error={err}
            onChange={(e) => setValue(e.target.value)}
            onBlur={() => setTouched(true)}
          />
        )}
      </div>
    </Sheet>
  );
}
