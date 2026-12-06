// Строка продавца на экране приложения (как SellerRow десктопного Маркета).

import { forwardRef, useState } from "react";
import { m as motion } from "motion/react";
import { ChevronRight } from "lucide-react";
import type { Offer } from "../../../api/types";
import { Price, SellerAvatar } from "../../../components/ui";
import { countLabel } from "../../../lib/format";
import { storefrontLabel } from "../../../lib/labels";
import { haptic } from "../../../lib/telegram";
import { springs } from "../../../lib/motion";
import { Rating } from "../../shared/Rating";

export const OfferRow = forwardRef<HTMLButtonElement, { offer: Offer; cheapest: boolean; index: number; onPick: (o: Offer) => void }>(function OfferRow(
  { offer, cheapest, index, onPick },
  ref,
) {
  const s = offer.seller;
  // См. .glass--entering в glass.css: пока строка влетает (opacity+y+scale лесенкой),
  // у неё самой нет backdrop-filter — на экране приложения может появляться сразу
  // несколько продавцов, и без этого каждый кадр входной анимации пересчитывает
  // размытие под каждой строкой одновременно. Снимается один раз после входа.
  const [entered, setEntered] = useState(false);
  return (
    <motion.button
      ref={ref}
      layout="position"
      type="button"
      className={`offer-row glass glass--regular ${entered ? "" : "glass--entering"}`}
      initial={{ opacity: 0, y: 16, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1, transition: { ...springs.gentle, delay: Math.min(index, 8) * 0.05 } }}
      exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.15 } }}
      transition={springs.layout}
      onAnimationComplete={() => setEntered(true)}
      whileTap={{ scale: 0.98 }}
      onClick={() => {
        haptic.press();
        onPick(offer);
      }}
    >
      <SellerAvatar name={s.display_name} size={46} verified={s.verified} />
      <span className="offer-row__body">
        <span className="offer-row__name">
          <span className="offer-row__title">{s.display_name}</span>
          {cheapest && <span className="tag tag--lime">Дешевле всех</span>}
        </span>
        <span className="offer-row__meta">
          <Rating value={s.rating} />
          <span className="offer-row__sep" />
          <span>{countLabel(s.sales, "продажа", "продажи", "продаж")}</span>
          <span className="offer-row__sep" />
          <span>{storefrontLabel(offer.storefront)}</span>
        </span>
      </span>
      <span className="offer-row__price">
        <Price amount={offer.price} size="md" />
        <ChevronRight aria-hidden="true" />
      </span>
    </motion.button>
  );
});
