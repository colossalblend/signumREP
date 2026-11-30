// Аватар продавца: градиент стабильного оттенка по имени (как в десктопном Маркете) + буква.
// verified — маленькая лаймовая галочка.
//
// <SellerAvatar name={seller.display_name} size={40} verified={seller.verified} />

import type { CSSProperties } from "react";
import { initial, stableHue } from "../../lib/format";
import "./avatars.css";

export interface SellerAvatarProps {
  name: string;
  size?: number;
  verified?: boolean;
  /** Обводка цветом фона — для «стопки» аватаров. */
  ring?: boolean;
  className?: string;
}

export function SellerAvatar({ name, size = 40, verified = false, ring = false, className = "" }: SellerAvatarProps) {
  const hue = stableHue(name);
  const style = {
    width: size,
    height: size,
    "--h": hue,
    fontSize: Math.round(size * 0.42),
    borderRadius: Math.round(size * 0.34),
  } as CSSProperties;
  return (
    <span className={`seller-avatar ${ring ? "has-ring" : ""} ${className}`} style={style} aria-hidden="true">
      <span className="seller-avatar__letter">{initial(name)}</span>
      {verified && (
        <span className="seller-avatar__badge" style={{ width: Math.max(14, size * 0.38), height: Math.max(14, size * 0.38) }}>
          <svg viewBox="0 0 16 16" fill="none">
            <path d="M4.2 8.4 6.8 11l5-6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      )}
    </span>
  );
}
