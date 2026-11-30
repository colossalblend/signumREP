import { stableHue } from "../../../lib/format";

/** Стабильный цвет #RRGGBB по названию (для иконок без своего цвета). */
export function colorFor(name: string): string {
  const h = stableHue(name) / 360;
  const s = 0.62;
  const l = 0.52;
  const k = (n: number) => (n + h * 12) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const hex = (x: number) => Math.round(x * 255).toString(16).padStart(2, "0");
  return `#${hex(f(0))}${hex(f(8))}${hex(f(4))}`;
}
