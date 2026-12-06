/**
 * Акцентный цвет: из одного выбранного цвета строим весь ряд оттенков, которые
 * интерфейс берёт из CSS-переменных (`--brand-*`, `--accent-*`, `--on-accent`).
 *
 * Значения переменных — RGB-тройки «r g b» без запятых: так их можно
 * использовать и как `rgb(var(--brand-500))`, и с прозрачностью
 * `rgb(var(--brand-500) / 0.35)`, и в Tailwind через `<alpha-value>`.
 *
 * Оттенки строятся в OKLCH: светлота меняется равномерно для глаза, тон
 * сохраняется, а насыщенность ужимается до охвата sRGB. Цвета, на которых
 * лежит текст (кнопки, переключатели, подписи-ссылки), подбираются так, чтобы
 * контраст был не ниже WCAG AA (4.5:1).
 *
 * Фирменный цвет Signum — это `null`: тогда переменные не задаются вовсе и
 * действуют значения из index.css, то есть основной дизайн остаётся ровно
 * таким, каким был.
 */

export type Rgb = readonly [number, number, number];

/** Фирменный цвет Signum (brand-500). */
export const BRAND_ACCENT = "#5b6cf0";

export interface AccentPreset {
  hex: string;
  name: string;
}

/**
 * Палитра акцентов Windows (Параметры → Персонализация → Цвета), в том же
 * порядке: по столбцам слева направо, как её показывает сама Windows.
 */
export const WINDOWS_ACCENTS: AccentPreset[] = [
  { hex: "#FFB900", name: "Жёлтое золото" },
  { hex: "#FF8C00", name: "Золото" },
  { hex: "#F7630C", name: "Светло-оранжевый" },
  { hex: "#CA5010", name: "Тёмно-оранжевый" },
  { hex: "#DA3B01", name: "Ржавый" },
  { hex: "#EF6950", name: "Бледно-ржавый" },
  { hex: "#D13438", name: "Кирпичный" },
  { hex: "#FF4343", name: "Ярко-красный" },
  { hex: "#E74856", name: "Бледно-красный" },
  { hex: "#E81123", name: "Красный" },
  { hex: "#EA005E", name: "Ярко-розовый" },
  { hex: "#C30052", name: "Розовый" },
  { hex: "#E3008C", name: "Светлая слива" },
  { hex: "#BF0077", name: "Слива" },
  { hex: "#C239B3", name: "Светлая орхидея" },
  { hex: "#9A0089", name: "Орхидея" },
  { hex: "#0078D4", name: "Синий по умолчанию" },
  { hex: "#0063B1", name: "Морской синий" },
  { hex: "#8E8CD8", name: "Фиолетово-красный светлый" },
  { hex: "#6B69D6", name: "Фиолетово-красный" },
  { hex: "#8764B8", name: "Светлый ирис" },
  { hex: "#744DA9", name: "Ирис" },
  { hex: "#B146C2", name: "Светлый фиолетовый" },
  { hex: "#881798", name: "Фиолетовый" },
  { hex: "#0099BC", name: "Прохладный голубой" },
  { hex: "#2D7D9A", name: "Морская волна" },
  { hex: "#00B7C3", name: "Бирюзовый" },
  { hex: "#038387", name: "Тёмная бирюза" },
  { hex: "#00B294", name: "Мята" },
  { hex: "#018574", name: "Тёмная мята" },
  { hex: "#00CC6A", name: "Яркий зелёный" },
  { hex: "#10893E", name: "Зелёный" },
  { hex: "#7A7574", name: "Серый" },
  { hex: "#5D5A58", name: "Тёмно-серый" },
  { hex: "#68768A", name: "Синевато-серый" },
  { hex: "#515C6B", name: "Грифельный" },
  { hex: "#567C73", name: "Шалфей" },
  { hex: "#486860", name: "Тёмный шалфей" },
  { hex: "#498205", name: "Оливковый" },
  { hex: "#107C10", name: "Тёмно-зелёный" },
  { hex: "#767676", name: "Нейтральный серый" },
  { hex: "#4C4A48", name: "Графит" },
  { hex: "#69797E", name: "Сланец" },
  { hex: "#4A5459", name: "Тёмный сланец" },
  { hex: "#647C64", name: "Мох" },
  { hex: "#525E54", name: "Тёмный мох" },
  { hex: "#847545", name: "Хаки" },
  { hex: "#7E735F", name: "Тёмный хаки" },
];

// ---------------------------------------------------------------- разбор ---

const HEX_RE = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** «#abc», «abc», «#aabbcc» → «#aabbcc»; иначе null. */
export function normalizeHex(input: string | null | undefined): string | null {
  if (!input) return null;
  const match = HEX_RE.exec(input.trim());
  if (!match) return null;
  let body = match[1].toLowerCase();
  if (body.length === 3) body = body.split("").map(ch => ch + ch).join("");
  return `#${body}`;
}

export function hexToRgb(hex: string): Rgb {
  const normalized = normalizeHex(hex) ?? BRAND_ACCENT;
  const n = Number.parseInt(normalized.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map(v => clamp255(v).toString(16).padStart(2, "0")).join("")}`;
}

function clamp255(v: number) {
  return Math.max(0, Math.min(255, Math.round(v)));
}

export function triplet(rgb: Rgb): string {
  return `${clamp255(rgb[0])} ${clamp255(rgb[1])} ${clamp255(rgb[2])}`;
}

// ------------------------------------------------------------- HSV (picker) ---

export function rgbToHsv([r, g, b]: Rgb): [number, number, number] {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, max ? d / max : 0, max];
}

export function hsvToRgb(h: number, s: number, v: number): Rgb {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  const [r, g, b] =
    h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x]
    : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [clamp255((r + m) * 255), clamp255((g + m) * 255), clamp255((b + m) * 255)];
}

// ---------------------------------------------------------------- WCAG ---

function toLinear(c: number) {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function fromLinear(v: number) {
  const c = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
  return c * 255;
}

export function luminance([r, g, b]: Rgb): number {
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

export function contrast(a: Rgb, b: Rgb): number {
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];

// --------------------------------------------------------------- OKLCH ---

type Lch = [number, number, number];

function rgbToOklch([r, g, b]: Rgb): Lch {
  const lr = toLinear(r), lg = toLinear(g), lb = toLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  let h = (Math.atan2(B, A) * 180) / Math.PI;
  if (h < 0) h += 360;
  return [L, Math.hypot(A, B), h];
}

function oklchToLinear(L: number, C: number, h: number): [number, number, number] {
  const hr = (h * Math.PI) / 180;
  const A = C * Math.cos(hr), B = C * Math.sin(hr);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** OKLCH → sRGB с ужатием насыщенности до охвата (тон и светлота сохраняются). */
function oklchToRgb(L: number, C: number, h: number): Rgb {
  const Lc = Math.max(0, Math.min(1, L));
  const inGamut = (c: number) => oklchToLinear(Lc, c, h).every(v => v >= -1e-4 && v <= 1 + 1e-4);
  let c = C;
  if (!inGamut(c)) {
    let lo = 0, hi = C;
    for (let i = 0; i < 24; i += 1) {
      const mid = (lo + hi) / 2;
      if (inGamut(mid)) lo = mid; else hi = mid;
    }
    c = lo;
  }
  const lin = oklchToLinear(Lc, c, h);
  return [clamp255(fromLinear(lin[0])), clamp255(fromLinear(lin[1])), clamp255(fromLinear(lin[2]))];
}

/** Цвет с той же насыщенностью и тоном, но другой светлотой. */
function shade(base: Lch, L: number, chromaScale = 1, hueShift = 0): Rgb {
  return oklchToRgb(L, base[1] * chromaScale, (base[2] + hueShift + 360) % 360);
}

/** Сдвигает светлоту, пока условие не выполнится (шаг 0.01, не дальше границы). */
function walkLightness(base: Lch, startL: number, dir: 1 | -1, ok: (rgb: Rgb) => boolean, chromaScale = 1): Rgb {
  let L = startL;
  let rgb = shade(base, L, chromaScale);
  for (let i = 0; i < 100 && !ok(rgb); i += 1) {
    L += dir * 0.01;
    if (L <= 0 || L >= 1) break;
    rgb = shade(base, L, chromaScale);
  }
  return rgb;
}

// ------------------------------------------------------------ derivation ---

/** Фоны, на которых акцент работает как текст (самые неблагоприятные). */
const DARK_SURFACES: Rgb[] = [[22, 29, 44], [32, 32, 32], [44, 44, 44]];
const LIGHT_SURFACES: Rgb[] = [[255, 255, 255], [243, 243, 243], [244, 246, 251]];

function minContrast(color: Rgb, surfaces: Rgb[]) {
  return Math.min(...surfaces.map(s => contrast(color, s)));
}

export interface AccentInfo {
  /** Нормализованный HEX выбранного цвета. */
  hex: string;
  /** Переменные для `<html style>`. */
  vars: Record<string, string>;
  /** Цвет текста на заливке основной кнопки и контраст с ней. */
  onAccent: "white" | "black";
  buttonContrast: number;
  /** Контраст акцентного текста (ссылок) с тёмным и светлым фоном. */
  textContrastDark: number;
  textContrastLight: number;
}

/**
 * Полный набор переменных для выбранного цвета. Набор одинаков для обоих
 * дизайнов: основной берёт `--brand-*`, Windows 11 — `--accent-fill-*` и
 * `--accent-text-*` своей темы.
 */
export function deriveAccent(input: string): AccentInfo {
  const hex = normalizeHex(input) ?? BRAND_ACCENT;
  const base = hexToRgb(hex);
  const lch = rgbToOklch(base);
  const [L] = lch;

  // Почти серые цвета: OKLCH-тон у них случайный, оставляем насыщенность как есть.
  const scale = (l: number, chroma = 1) => shade(lch, l, chroma);

  // Заливка кнопок основного дизайна. Светлые цвета (жёлтый, мята) оставляем
  // как есть и пишем по ним чёрным; остальные слегка затемняем, пока белый
  // текст не наберёт 4.5:1 — так, как Windows строит AccentDark для кнопок.
  const lightAccent = contrast(BLACK, base) >= 7.5;
  const onAccent: Rgb = lightAccent ? BLACK : WHITE;
  const fill = lightAccent
    ? base
    : walkLightness(lch, L, -1, rgb => contrast(WHITE, shade(lch, rgbToOklch(rgb)[0] + 0.012)) >= 4.5);
  const fillL = rgbToOklch(fill)[0];
  const gradFrom = scale(fillL + 0.012);
  const gradTo = scale(fillL - 0.045);

  // Текст-акцент: на тёмных поверхностях — светлый оттенок, на светлых — тёмный.
  const text300 = walkLightness(lch, Math.min(Math.max(L + 0.19, 0.78), 0.9), 1, rgb => minContrast(rgb, DARK_SURFACES) >= 6, 0.85);
  const ink = walkLightness(lch, Math.min(L - 0.12, 0.47), -1, rgb => minContrast(rgb, LIGHT_SURFACES) >= 6.5);
  const inkSoft = walkLightness(lch, Math.min(L - 0.07, 0.52), -1, rgb => minContrast(rgb, LIGHT_SURFACES) >= 5);

  // Windows 11: в тёмной теме заливка — светлый оттенок с чёрным текстом
  // (AccentLight2), в светлой — тёмный с белым (AccentDark1).
  const winDarkFill = walkLightness(lch, Math.max(L, 0.76), 1, rgb => contrast(BLACK, rgb) >= 8);
  const winLightFill = walkLightness(lch, Math.min(L, 0.5), -1, rgb => contrast(WHITE, rgb) >= 5);
  const winDarkText = walkLightness(lch, Math.min(Math.max(L + 0.25, 0.84), 0.92), 1, rgb => minContrast(rgb, DARK_SURFACES) >= 7, 0.8);
  const winLightText = walkLightness(lch, Math.min(L - 0.1, 0.44), -1, rgb => minContrast(rgb, LIGHT_SURFACES) >= 7);

  const vars: Record<string, string> = {
    "--brand-50": triplet(scale(0.965, 0.14)),
    "--brand-100": triplet(scale(0.935, 0.28)),
    "--brand-200": triplet(scale(0.875, 0.5)),
    "--brand-300": triplet(text300),
    "--brand-400": triplet(scale(Math.min(L + 0.09, 0.86))),
    "--brand-500": triplet(base),
    "--brand-600": triplet(scale(L - 0.08)),
    "--brand-700": triplet(scale(L - 0.135)),
    "--brand-ink": triplet(ink),
    "--brand-ink-soft": triplet(inkSoft),
    "--brand-grad-from": triplet(gradFrom),
    "--brand-grad-to": triplet(gradTo),
    "--brand-grad-soft": triplet(scale(Math.min(L + 0.04, 0.9))),
    "--brand-vivid": triplet(shade(lch, Math.min(L + 0.03, 0.9), 1.15)),
    "--brand-vivid-soft": triplet(shade(lch, Math.min(L + 0.07, 0.9), 1.1)),
    "--brand-lilac": triplet(shade(lch, Math.min(L + 0.2, 0.9), 0.9, 25)),
    "--brand-lilac-soft": triplet(shade(lch, Math.min(L + 0.24, 0.92), 0.6, 20)),
    "--brand-ink-lilac": triplet(inkSoft),
    "--brand-vivid-text": triplet(shade(lch, Math.min(L + 0.07, 0.9), 1.1)),
    "--brand-wash": triplet(scale(0.965, 0.14)),
    "--accent-fill": triplet(fill),
    "--on-accent": triplet(onAccent),
    "--win-accent-dark": triplet(winDarkFill),
    "--win-accent-light": triplet(winLightFill),
    "--win-accent-text-dark": triplet(winDarkText),
    "--win-accent-text-light": triplet(winLightText),
  };

  return {
    hex,
    vars,
    onAccent: lightAccent ? "black" : "white",
    buttonContrast: contrast(onAccent, gradFrom),
    textContrastDark: minContrast(text300, DARK_SURFACES),
    textContrastLight: minContrast(ink, LIGHT_SURFACES),
  };
}

/** Имена всех переменных, которые может задать акцент (чтобы снять их). */
export const ACCENT_VAR_NAMES = Object.keys(deriveAccent(BRAND_ACCENT).vars);
