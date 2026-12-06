// Плавающий стеклянный таб-бар снизу. Активная вкладка подсвечена «жидкой» каплей,
// которая перетекает между вкладками (motion layoutId). Учитывает нижнюю безопасную зону.
//
// <TabBar items={[{ to: "/", label: "Маркет", icon: <Store /> }, …]} />

import type { CSSProperties, ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { LayoutGroup, m as motion } from "motion/react";
import { haptic } from "../../lib/telegram";
import { springs } from "../../lib/motion";
import "./tabbar.css";

export interface TabItem {
  to: string;
  label: string;
  icon: ReactNode;
  badge?: number;
  /** Пути, при которых вкладка тоже активна (по префиксу). По умолчанию — сам `to`. */
  match?: string[];
}

function isActive(pathname: string, item: TabItem): boolean {
  const prefixes = item.match ?? [item.to];
  return prefixes.some((p) => (p === "/" ? pathname === "/" || pathname.startsWith("/app/") : pathname === p || pathname.startsWith(p + "/")));
}

export function TabBar({ items }: { items: TabItem[] }) {
  const { pathname } = useLocation();
  return (
    <LayoutGroup id="tabbar">
      {/* Появление/уход анимируем на самом fixed-элементе. Раньше оболочка заворачивала таб-бар
          в motion.div с transform — а transform у предка делает его контейнером для position:
          fixed, и на время анимации бар позиционировался от этой обёртки в конце страницы:
          прыгал за нижний край и обратно при возврате на корневой экран. */}
      <motion.nav
        className="tabbar glass glass--chrome"
        data-refract="true"
        aria-label="Разделы"
        style={{ "--tabs": items.length } as CSSProperties}
        initial={{ y: 96, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 96, opacity: 0 }}
        transition={springs.sheet}
      >
        {items.map((item) => {
          const active = isActive(pathname, item);
          return (
            <Link
              key={item.to}
              to={item.to}
              replace
              className={`tabbar__item ${active ? "is-active" : ""}`}
              aria-current={active ? "page" : undefined}
              onClick={() => !active && haptic.select()}
            >
              {active && <motion.span layoutId="tabbar-liquid" className="tabbar__blob" transition={springs.liquid} />}
              <motion.span className="tabbar__icon" animate={{ y: active ? -1 : 0, scale: active ? 1.08 : 1 }} transition={springs.bouncy}>
                {item.icon}
                {item.badge !== undefined && item.badge > 0 && <span className="tabbar__badge t-num">{item.badge > 9 ? "9+" : item.badge}</span>}
              </motion.span>
              <span className="tabbar__label">{item.label}</span>
            </Link>
          );
        })}
      </motion.nav>
    </LayoutGroup>
  );
}
