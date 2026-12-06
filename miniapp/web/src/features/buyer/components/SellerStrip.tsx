// Лента продавцов над каталогом: горизонтальные стеклянные карточки, нажатие — фильтр.

import { useState } from "react";
import { m as motion } from "motion/react";
import { Check } from "lucide-react";
import type { SellerSummary } from "../../../api/types";
import { Price, SellerAvatar } from "../../../components/ui";
import { countLabel } from "../../../lib/format";
import { haptic } from "../../../lib/telegram";
import { springs } from "../../../lib/motion";
import { Rating } from "../../shared/Rating";

/** animateIn=false — лента уже была на экране (каталог из кэша): без повторной «лесенки». */
export function SellerStrip({ sellers, active, onPick, animateIn = true }: { sellers: SellerSummary[]; active?: string; onPick: (id: string | undefined) => void; animateIn?: boolean }) {
  return (
    <div className="h-scroll seller-strip" aria-label="Продавцы">
      {sellers.map((s, i) => (
        <SellerCard key={s.id} seller={s} index={i} active={active} onPick={onPick} animateIn={animateIn} />
      ))}
    </div>
  );
}

function SellerCard({ seller: s, index: i, active, onPick, animateIn }: { seller: SellerSummary; index: number; active?: string; onPick: (id: string | undefined) => void; animateIn: boolean }) {
  const on = active === s.id;
  // Пока карточка влетает (opacity+x+scale лесенкой), у неё самой временно нет
  // backdrop-filter — см. .glass--entering в glass.css. Несколько карточек ленты
  // появляются почти одновременно: без этого браузер пересчитывает размытие фона
  // под каждой движущейся карточкой каждый кадр — и это даёт заметные лаги именно
  // в момент загрузки каталога. Классом управляем один раз (не на каждый кадр).
  const [entered, setEntered] = useState(!animateIn);
  return (
    <motion.button
      type="button"
      aria-pressed={on}
      aria-label={`${s.display_name}: показать только его приложения`}
      className={`seller-card glass glass--regular ${entered ? "" : "glass--entering"} ${on ? "is-active" : ""} ${active && !on ? "is-dim" : ""}`}
      initial={animateIn ? { opacity: 0, x: 24, scale: 0.96 } : false}
      animate={{ opacity: 1, x: 0, scale: 1, transition: { ...springs.gentle, delay: Math.min(i, 6) * 0.05 } }}
      onAnimationComplete={() => setEntered(true)}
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
}
