// «Есть проблема»: короткое описание (10–500 символов) → POST /orders/{id}/dispute.

import { useEffect, useState } from "react";
import { api, errorMessage, newIdempotencyKey } from "../../../api";
import type { Order } from "../../../api/types";
import { Chip, GlassButton, Sheet, TextArea, toast } from "../../../components/ui";
import { haptic } from "../../../lib/telegram";
import { plural } from "../../../lib/format";

const QUICK = ["Не пришёл код", "Пароль не подходит", "Приложение не устанавливается", "Аккаунт просит что-то ещё"];

export function DisputeSheet({ open, onClose, order, onOrder }: { open: boolean; onClose: () => void; order: Order; onOrder: (o: Order) => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState(newIdempotencyKey);
  const len = text.trim().length;
  const valid = len >= 10 && len <= 500;

  useEffect(() => {
    if (open) setKey(newIdempotencyKey());
  }, [open]);

  const submit = async () => {
    if (!valid) return;
    setBusy(true);
    try {
      const next = await api.orders.dispute(order.id, text.trim(), { idempotencyKey: key });
      haptic.warning();
      onOrder(next);
      setText("");
      onClose();
      toast("Передали администратору", { description: "Ответ придёт в бота" });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      dismissible={!busy}
      title="Что случилось?"
      subtitle="Администратор разберётся и напишет в бота"
      footer={
        <GlassButton size="lg" block variant="danger" loading={busy} disabled={!valid} onClick={submit}>
          Отправить
        </GlassButton>
      }
    >
      <div className="stack" style={{ gap: 14 }}>
        <div className="dispute-quick" role="group" aria-label="Быстрый ответ">
          {QUICK.map((q) => (
            <Chip key={q} selected={text.startsWith(q)} onClick={() => setText((t) => (t.startsWith(q) ? t : `${q}. ${t}`))}>
              {q}
            </Chip>
          ))}
        </div>
        <TextArea
          label="Опишите коротко"
          placeholder="Например: ввёл код, но App Store пишет, что он неверный"
          maxLength={500}
          showCount
          rows={4}
          value={text}
          onChange={(e) => setText(e.target.value)}
          hint={len > 0 && len < 10 ? `Ещё хотя бы ${10 - len} ${plural(10 - len, "символ", "символа", "символов")}` : undefined}
        />
      </div>
    </Sheet>
  );
}
