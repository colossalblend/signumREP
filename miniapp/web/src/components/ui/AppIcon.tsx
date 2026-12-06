// Иконка приложения: картинка (icon_url) или цветной «сквиркл» с буквой. Одинаковое
// скругление 22.4% (как в iOS) и мягкая цветная тень снизу.
//
// <AppIcon app={app} size={64} />  <AppIcon app={order.app} size={40} shadow={false} />

import { useState, type CSSProperties } from "react";
import { m as motion } from "motion/react";
import { initial } from "../../lib/format";
import "./avatars.css";

export interface AppIconProps {
  app: { title: string; color: string; icon_url?: string; id?: string };
  size?: number;
  /** Цветная тень под иконкой. */
  shadow?: boolean;
  /** layoutId для shared-element перехода «карточка → экран приложения». */
  layoutId?: string;
  className?: string;
}

/** Тёмный или светлый текст поверх цвета (по относительной яркости). */
function readableOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return "#fff";
  const n = parseInt(m[1], 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return L > 0.45 ? "#1E1418" : "#FFFFFF";
}

export function AppIcon({ app, size = 56, shadow = true, layoutId, className = "" }: AppIconProps) {
  const [broken, setBroken] = useState(false);
  const style = {
    width: size,
    height: size,
    "--app-color": app.color,
    "--app-ink": readableOn(app.color),
    fontSize: Math.round(size * 0.42),
  } as CSSProperties;
  const showImage = !!app.icon_url && !broken;
  return (
    <motion.span layoutId={layoutId} className={`app-icon ${shadow ? "has-shadow" : ""} ${className}`} style={style} aria-hidden="true">
      {showImage ? (
        <img src={app.icon_url} alt="" draggable={false} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
      ) : (
        <span className="app-icon__letter">{initial(app.title)}</span>
      )}
    </motion.span>
  );
}
