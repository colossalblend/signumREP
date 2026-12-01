// Правила покупки — открываются ВНУТРИ мини-аппа (шит поверх текущего экрана),
// а не во внешнем браузере. Содержимое общее с public/terms.html — см. terms-content.tsx.
//
// <TermsSheet open={open} onClose={() => setOpen(false)} />

import { Sheet } from "../../components/ui";
import { TermsContent } from "./terms-content";
import "./terms.css";

export function TermsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="Правила покупки" maxHeight="85vh">
      <TermsContent />
    </Sheet>
  );
}
