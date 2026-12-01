// SVG-фильтры «жидкого стекла» + определение, можно ли включать настоящее преломление.
//
// backdrop-filter: url(#lg-refract) по спецификации работает только в Chromium.
// Safari/WKWebView (iOS, macOS) парсит url() и молча ничего не рисует, поэтому
// CSS.supports там врёт — определяем движок в рантайме по userAgentData/UA.
// Android (и официальный Telegram, и сторонние клиенты вроде exteraless) технически
// Chromium, но в их встроенном WebView этот фильтр не ускоряется GPU и на анимации
// (таб-бар, нажатия) даёт заметные лаги — там всегда только блюр, см. supportsRefraction().
// Атрибут <html data-lg="refract"> ставится ТОЛЬКО после монтирования <svg> с фильтрами,
// иначе Chromium успевает отрисовать кадр со ссылкой на несуществующий фильтр (вспышка).

import { useLayoutEffect } from "react";
import { platform } from "../../lib/telegram";

type Brand = { brand: string; version: string };

/** true — браузер умеет SVG-фильтры в backdrop-filter (Chromium, не iOS, без «меньше прозрачности»). */
export function supportsRefraction(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  // На iOS любой браузер — WebKit.
  if (/iPhone|iPad|iPod/i.test(ua)) return false;
  // Android: UA почти всегда «Chromium», но встроенный WebView (официальный Telegram и
  // особенно сторонние клиенты вроде exteraless) не ускоряет backdrop-filter с url()-фильтром —
  // перерисовка на каждый кадр роняет FPS сильнее, чем на обычном Chrome-таб. Платформу
  // сообщает сам Telegram (надёжнее, чем парсить UA), поэтому для Android — всегда только блюр.
  if (platform() === "android") return false;
  const uaData = (navigator as Navigator & { userAgentData?: { brands?: Brand[] } }).userAgentData;
  const chromium = uaData?.brands
    ? uaData.brands.some((b) => /Chromium|Google Chrome|Microsoft Edge|Opera|YaBrowser/i.test(b.brand))
    : /Chrome\/\d+|CriOS|Edg\//.test(ua) && !/Firefox|FxiOS/.test(ua);
  if (!chromium) return false;
  const css = window.CSS;
  if (!css?.supports?.("backdrop-filter", "blur(1px)")) return false;
  if (window.matchMedia?.("(prefers-reduced-transparency: reduce)").matches) return false;
  // Слабые устройства: меньше 4 ядер — только блюр (url()-фильтр перерисовывается на каждом кадре).
  const cores = navigator.hardwareConcurrency ?? 8;
  if (cores < 4) return false;
  return true;
}

// Карта смещений: R — смещение по X, B — по Y. Центр нейтральный (128), к краям — сильнее,
// как у линзы. Растягивается на элемент (preserveAspectRatio="none").
const DISPLACEMENT_MAP =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" preserveAspectRatio="none">
<defs>
<linearGradient id="r" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#f00"/><stop offset="1" stop-color="#000"/></linearGradient>
<linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#00f"/><stop offset="1" stop-color="#000"/></linearGradient>
<filter id="f" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="16"/></filter>
</defs>
<rect width="200" height="200" fill="#000"/>
<rect width="200" height="200" fill="url(#r)"/>
<rect width="200" height="200" fill="url(#b)" style="mix-blend-mode:screen"/>
<rect x="26" y="26" width="148" height="148" rx="44" fill="#808080" filter="url(#f)"/>
</svg>`,
  );

// Карта кромки для бликов feSpecularLighting: светлая рамка, мягко уходящая внутрь.
const RIM_MAP =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" preserveAspectRatio="none">
<defs><filter id="f" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="5"/></filter></defs>
<rect x="5" y="5" width="190" height="190" rx="46" fill="none" stroke="#fff" stroke-width="10" filter="url(#f)"/>
</svg>`,
  );

function RefractFilter({ id, scale, spec }: { id: string; scale: number; spec: number }) {
  return (
    <filter id={id} x="0" y="0" width="100%" height="100%" filterUnits="objectBoundingBox" colorInterpolationFilters="sRGB">
      <feImage href={DISPLACEMENT_MAP} x="0" y="0" width="100%" height="100%" preserveAspectRatio="none" result="map" />
      <feDisplacementMap in="SourceGraphic" in2="map" scale={scale} xChannelSelector="R" yChannelSelector="B" result="refracted" />
      <feImage href={RIM_MAP} x="0" y="0" width="100%" height="100%" preserveAspectRatio="none" result="rim" />
      <feSpecularLighting in="rim" surfaceScale="3" specularConstant="0.85" specularExponent="24" lightingColor="#fff6ec" result="spec">
        <feDistantLight azimuth="235" elevation="42" />
      </feSpecularLighting>
      <feComposite in="spec" in2="rim" operator="in" result="specRim" />
      <feComposite in="refracted" in2="specRim" operator="arithmetic" k1="0" k2="1" k3={spec} k4="0" />
    </filter>
  );
}

/**
 * Монтируется один раз (main.tsx). Держит фильтры #lg-refract-soft / #lg-refract / #lg-refract-strong.
 *
 * На устройствах без поддержки (iOS/Safari, Android-WebView, слабые CPU — см. supportsRefraction())
 * не монтирует даже сам <svg>: без этого три фильтра (feImage ×2 + feDisplacementMap +
 * feSpecularLighting + feComposite ×2 на каждый) всё равно создавались бы в DOM и парсились
 * движком рендеринга, хотя CSS их там никогда не применяет (data-lg остаётся "blur") — лишняя
 * работа на старте именно там, где и так не хватает производительности для url()-фильтра.
 */
export function LiquidGlassDefs() {
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (!supportsRefraction()) {
      root.dataset.lg = "blur";
      return;
    }
    // Два кадра: SVG уже в DOM и разобран — только потом включаем url()-фильтр.
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        root.dataset.lg = "refract";
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      root.dataset.lg = "blur";
    };
  }, []);

  if (!supportsRefraction()) return null;

  return (
    <svg aria-hidden="true" focusable="false" width="0" height="0" style={{ position: "absolute", width: 0, height: 0, overflow: "hidden", pointerEvents: "none" }}>
      <defs>
        <RefractFilter id="lg-refract-soft" scale={-22} spec={0.22} />
        <RefractFilter id="lg-refract" scale={-48} spec={0.32} />
        <RefractFilter id="lg-refract-strong" scale={-80} spec={0.42} />
      </defs>
    </svg>
  );
}
