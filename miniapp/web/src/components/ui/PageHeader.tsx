// Шапка страницы: крупный заголовок Unbounded, который при прокрутке «уезжает» в компактную
// стеклянную полоску сверху. Вне Telegram (нет нативной BackButton) слева появляется своя
// кнопка «Назад», если оболочка разрешила возврат.
//
// <PageHeader eyebrow="Маркет" title="Приложения" subtitle="12 предложений" actions={<IconButton …/>} />

import { useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, m as motion, useMotionValueEvent, useScroll, useTransform } from "motion/react";
import { ChevronLeft } from "lucide-react";
import { hasNativeBackButton, onBackVisibilityChange, triggerBack } from "../../lib/telegram";
import { springs } from "../../lib/motion";
import { IconButton } from "./IconButton";
import "./header.css";

export interface PageHeaderProps {
  title: ReactNode;
  /** Короткий заголовок для компактной полоски (по умолчанию = title, если это строка). */
  compactTitle?: string;
  eyebrow?: ReactNode;
  subtitle?: ReactNode;
  /** Кнопки справа (IconButton). */
  actions?: ReactNode;
  /** Контент под заголовком (поиск, сегменты). */
  children?: ReactNode;
  /** Слева от заголовка (иконка приложения и т.п.). */
  lead?: ReactNode;
}

function useBackVisible(): boolean {
  const [visible, setVisible] = useState(false);
  useEffect(() => onBackVisibilityChange(setVisible), []);
  return visible;
}

export function PageHeader({ title, compactTitle, eyebrow, subtitle, actions, children, lead }: PageHeaderProps) {
  const { scrollY } = useScroll();
  const [compact, setCompact] = useState(false);
  useMotionValueEvent(scrollY, "change", (y) => setCompact(y > 64));
  const scale = useTransform(scrollY, [0, 90], [1, 0.92]);
  const opacity = useTransform(scrollY, [0, 70], [1, 0]);
  const y = useTransform(scrollY, [0, 90], [0, -8]);
  const backVisible = useBackVisible();
  const showOwnBack = backVisible && !hasNativeBackButton();
  const small = compactTitle ?? (typeof title === "string" ? title : undefined);

  return (
    <>
      <AnimatePresence>
        {compact && (
          <motion.div
            className="page-bar glass glass--chrome"
            data-refract="true"
            initial={{ opacity: 0, y: -16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -16, transition: { duration: 0.16 } }}
            transition={springs.snappy}
          >
            <div className="page-bar__side">
              {showOwnBack && <IconButton icon={<ChevronLeft />} label="Назад" variant="ghost" onClick={triggerBack} />}
            </div>
            <span className="page-bar__title t-clamp-1">{small}</span>
            <div className="page-bar__side page-bar__side--end">{actions}</div>
          </motion.div>
        )}
      </AnimatePresence>

      <header className="page-header">
        {(showOwnBack || actions) && (
          <div className="page-header__top">
            <div>{showOwnBack && <IconButton icon={<ChevronLeft />} label="Назад" onClick={triggerBack} />}</div>
            <div className="page-header__actions">{actions}</div>
          </div>
        )}
        <motion.div className="page-header__titles" style={{ scale, opacity, y, transformOrigin: "0% 100%" }}>
          {lead && <div className="page-header__lead">{lead}</div>}
          <div className="page-header__text">
            {eyebrow && <div className="t-eyebrow page-header__eyebrow">{eyebrow}</div>}
            <h1 className="t-display page-header__title">{title}</h1>
            {subtitle && <p className="page-header__subtitle">{subtitle}</p>}
          </div>
        </motion.div>
        {children && <div className="page-header__extra">{children}</div>}
      </header>
    </>
  );
}
