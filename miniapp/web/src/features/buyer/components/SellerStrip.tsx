// Лента продавцов над каталогом: горизонтальные стеклянные карточки, нажатие — фильтр.

import { motion } from "motion/react";
import { Check } from "lucide-react";
import type { SellerSummary } from "../../../api/types";
import { Price, SellerAvatar } from "../../../components/ui";
import { countLabel } from "../../../lib/format";
import { haptic } from "../../../lib/telegram";
import { springs } from "../../../lib/motion";
import { Rating } from "../../shared/Rating";

export function SellerStrip({ sellers, active, onPick }: { sellers: SellerSummary[]; active?: string; onPick: (id: string | undefined) => void }) {
  return (
    <div className="h-scroll seller-strip" aria-label="Продавцы">
      {sellers.map((s, i) => {
        const on = active === s.id;
        return (
          <motion.button
            key={s.id}
            type="button"
            aria-pressed={on}
            aria-label={`${s.display_name}: показать только его приложения`}
            className={`seller-card glass glass--regular ${on ? "is-active" : ""} ${active && !on ? "is-dim" : ""}`}
            initial={{ opacity: 0, x: 24, scale: 0.96 }}
            animate={{ opacity: 1, x: 0, scale: 1, transition: { ...springs.gentle, delay: Math.min(i, 6) * 0.05 } }}
            whileTap={{ scale: 0.95 }}
            transition={springs.press}
            onClick={() => {
              haptic.select();
              onPick(on ? undefined : s.id);
            }}
          >
            <span className="seller-card__top">
              <SellerAvatar name={s.display_name} size={40} verified={s.verified} />
              {on && (
                <motion.span className="seller-card__on" initial={{ scale: 0, rotate: -40 }} animate={{ scale: 1, rotate: 0 }} transition={springs.bouncy}>
                  <Check aria-hidden="true" />
                </motion.span>
              )}
            </span>
            <span className="seller-card__name">{s.display_name}</span>
            <span className="seller-card__meta">
              <Rating value={s.rating} />
              <span>{countLabel(s.apps, "приложение", "приложения", "приложений")}</span>
            </span>
            {s.min_price !== null && (
              <span className="seller-card__price">
                <Price amount={s.min_price} prefix="от" size="sm" />
              </span>
            )}
          </motion.button>
        );
      })}
    </div>
  );
}
