// Скелетоны загрузки с мерцанием (shimmer бежит transform'ом — дёшево).
//
// <Skeleton w={56} h={56} r="squircle" />  <SkeletonText lines={2} />  <SkeletonRow />

import type { CSSProperties } from "react";
import "./skeleton.css";

export interface SkeletonProps {
  w?: number | string;
  h?: number | string;
  /** Токен скругления, "squircle" (иконка), "circle" или число. */
  r?: "xs" | "sm" | "md" | "lg" | "xl" | "pill" | "squircle" | "circle" | number;
  className?: string;
  style?: CSSProperties;
}

const px = (v: number | string | undefined) => (typeof v === "number" ? `${v}px` : v);

export function Skeleton({ w = "100%", h = 14, r = "sm", className = "", style }: SkeletonProps) {
  const radius = typeof r === "number" ? `${r}px` : r === "circle" ? "50%" : r === "squircle" ? "22.4%" : `var(--r-${r})`;
  return <span className={`skeleton ${className}`} aria-hidden="true" style={{ width: px(w), height: px(h), borderRadius: radius, ...style }} />;
}

export function SkeletonText({ lines = 3, lastWidth = "60%" }: { lines?: number; lastWidth?: string }) {
  return (
    <span className="skeleton-text" aria-hidden="true">
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} h={12} w={i === lines - 1 ? lastWidth : "100%"} r="pill" />
      ))}
    </span>
  );
}

/** Строка списка: иконка + две строки текста + цена справа. */
export function SkeletonRow({ icon = 52 }: { icon?: number }) {
  return (
    <span className="skeleton-row" aria-hidden="true">
      <Skeleton w={icon} h={icon} r="squircle" />
      <span className="skeleton-row__text">
        <Skeleton h={14} w="62%" r="pill" />
        <Skeleton h={11} w="38%" r="pill" />
      </span>
      <Skeleton h={22} w={56} r="pill" />
    </span>
  );
}
