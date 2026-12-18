import { useCallback, useLayoutEffect, useRef } from "react";

function motionAllowed() {
  return !document.documentElement.matches(".lite-reduce-motion, .static-panels")
    && !matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// Sample only the hovered icon. White backgrounds and transparent mask pixels
// shouldn't drown out a small, saturated mark on an otherwise neutral icon.
function iconColor(img: HTMLImageElement) {
  if (!img.naturalWidth) return;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 12;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;
  let pixels: Uint8ClampedArray;
  try {
    ctx.drawImage(img, 0, 0, 12, 12);
    pixels = ctx.getImageData(0, 0, 12, 12).data;
  } catch {
    // Cross-origin artwork without CORS keeps the catalog's own accent.
    return;
  }
  let r = 0, g = 0, b = 0, sum = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const [red, green, blue, alpha] = pixels.subarray(i, i + 4);
    const chroma = Math.max(red, green, blue) - Math.min(red, green, blue);
    const weight = alpha * chroma ** 2;
    if (chroma < 30 || alpha < 100) continue;
    r += red * weight;
    g += green * weight;
    b += blue * weight;
    sum += weight;
  }
  if (sum) return `rgb(${Math.round(r / sum)} ${Math.round(g / sum)} ${Math.round(b / sum)})`;
}

const sampled = new WeakMap<HTMLImageElement, string>();

export function lightCard({ currentTarget: card }: { currentTarget: HTMLElement }) {
  if (document.documentElement.matches('.lite-disable-blur, [data-design="win11"]')) return;
  const icon = card.querySelector("img");
  if (!icon || !icon.complete || !icon.naturalWidth || sampled.get(icon) === icon.currentSrc) return;
  sampled.set(icon, icon.currentSrc);
  const color = iconColor(icon);
  if (color) card.style.setProperty("--icon-light", color);
  else card.style.removeProperty("--icon-light");
}

export function useTabTransition(key: string) {
  const ref = useRef<HTMLDivElement>(null);
  const previous = useRef(key);
  useLayoutEffect(() => {
    if (previous.current === key) return;
    previous.current = key;
    if (!motionAllowed()) return;
    const change = ref.current?.animate([{ opacity: .35 }, { opacity: 1 }],
      { duration: 200, easing: "ease-out" });
    return () => change?.cancel();
  }, [key]);
  return ref;
}

// Preserve the trigger's position across an asynchronous offer lookup without
// retaining its DOM (the results grid can change during the request).
export function useCardOpening() {
  const origin = useRef<DOMRect | null>(null);
  const capture = useCallback((card?: HTMLElement) => {
    origin.current = card && motionAllowed() ? card.getBoundingClientRect() : null;
  }, []);
  const reveal = useCallback((panel: HTMLDivElement | null) => {
    const from = origin.current;
    if (!panel || !from || !motionAllowed()) return;
    origin.current = null;
    const to = panel.getBoundingClientRect();
    if (!to.width || !to.height) return;
    const x = from.left + from.width / 2 - to.left - to.width / 2;
    const y = from.top + from.height / 2 - to.top - to.height / 2;
    const scale = Math.max(.45, Math.min(.9, from.width / to.width, from.height / to.height));
    panel.animate([
      { transform: `translate(${x}px, ${y}px) scale(${scale})`, opacity: .25 },
      { transform: "none", opacity: 1 },
    ], { duration: 330, easing: "cubic-bezier(.19,.85,.25,1)" });
  }, []);
  return { capture, reveal };
}
