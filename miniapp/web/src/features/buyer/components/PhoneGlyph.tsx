// Маленький рисованный iPhone (вид сзади): форма корпуса, блок камер и число линз зависят
// от модели. Нужен, чтобы список моделей читался глазами, а не только текстом.
//
// Эпохи распознаются ЯВНО по категориям (а не одной эвристикой «квадрат да/нет») — иначе
// разные по форме модели (например iPhone X и iPhone 15) рисуются неотличимо одинаковым
// прямоугольником с другим числом камер. Каждая категория — это реальная форма корпуса:
//   duo          — складной iPhone Duo: видимый сгиб, второй модуль камеры снаружи
//   modern_pro   — 17/18 Pro(Max): квадратный модуль, 3 линзы
//   modern_plain — 17, modern_plain_16 — 16/16 Plus (вертикальная пара линз)
//   modern_air   — iPhone Air: тонкий корпус, одна линза без модуля
//   modern_e     — 16e/17e: одна линза, чёлка (Dynamic Island эпохи)
//   classic_pro  — 11–15 Pro(Max): квадратный модуль, 3 линзы
//   classic_plain — 11–15 (не Pro): квадратный модуль, 2 линзы
//   x_era        — X/XS/XS Max: узкая вертикальная «таблетка» без квадратного модуля
//   xr           — XR: одна линза прямо на стекле, вовсе без модуля
//   se_legacy    — SE 2/3 поколения: корпус с кнопкой Home, одна линза без чёлки
//   legacy_home  — 8/8 Plus: корпус с кнопкой Home, линза со вспышкой

import { useId, type ReactNode } from "react";

type Kind =
  | "duo"
  | "modern_pro"
  | "modern_plain"
  | "modern_plain_16"
  | "modern_air"
  | "modern_e"
  | "classic_pro"
  | "classic_plain"
  | "x_era"
  | "xr"
  | "se_legacy"
  | "legacy_home";

const FINISHES = ["#FF8A3D", "#FF5D86", "#C4F03A", "#FFC83D", "#D886C4", "#8FB8FF"];

function kindOf(model: string): Kind {
  const m = model.toLowerCase();
  const pro = m.includes("pro");
  const gen = Number(/iphone (\d+)/.exec(m)?.[1] ?? 0);
  const duo = m.includes("duo");
  const air = /\biphone air\b/.test(m);
  const eModel = /iphone \d+e\b/.test(m);
  const se = m.includes(" se");
  const xr = m.includes("xr");
  const xs = m.includes("xs");
  const xPlain = /\biphone x\b/.test(m) && !xs && !xr;
  const is8 = gen === 8;

  if (duo) return "duo";
  if (air) return "modern_air";
  if (se && gen === 0) return "se_legacy";
  if (xs || xPlain) return "x_era";
  if (xr) return "xr";
  if (is8) return "legacy_home";
  if (eModel) return gen >= 16 ? "modern_e" : "classic_plain";
  if (gen >= 17) return pro ? "modern_pro" : "modern_plain";
  if (gen === 16) return pro ? "modern_pro" : "modern_plain_16";
  if (gen >= 11) return pro ? "classic_pro" : "classic_plain";
  return "classic_plain";
}

function finishOf(model: string): string {
  const m = model.toLowerCase();
  const pro = m.includes("pro");
  const gen = Number(/iphone (\d+)/.exec(m)?.[1] ?? 0);
  return FINISHES[(gen + (pro ? 2 : 0) + m.length) % FINISHES.length];
}

export function PhoneGlyph({ model, size = 40, muted = false }: { model: string; size?: number; muted?: boolean }) {
  const uid = useId().replace(/:/g, "");
  const kind = kindOf(model);
  const finish = finishOf(model);
  const w = size * 0.56;
  const h = size;
  const fill = `url(#pg-${uid})`;

  const lens = (cx: number, cy: number, r: number) => (
    <g key={`${cx}-${cy}`}>
      <circle cx={cx} cy={cy} r={r} fill="#1A1216" />
      <circle cx={cx} cy={cy} r={r * 0.55} fill="#3A2A34" />
      <circle cx={cx - r * 0.25} cy={cy - r * 0.3} r={r * 0.2} fill="#fff" opacity="0.55" />
    </g>
  );

  const defs = (
    <defs>
      <linearGradient id={`pg-${uid}`} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor={finish} stopOpacity="0.95" />
        <stop offset="1" stopColor={finish} stopOpacity="0.55" />
      </linearGradient>
    </defs>
  );

  const notch = <path d="M4 3.5 Q4 2 6 2 H14" stroke="#fff" strokeOpacity="0.45" strokeWidth="1.2" fill="none" strokeLinecap="round" />;
  const homeRing = (cy: number, r: number) => <circle cx="14" cy={cy} r={r} fill="none" stroke="#FFF3E6" strokeOpacity={r > 3.5 ? 0.55 : 0.4} strokeWidth={r > 3.5 ? 1.1 : 1} />;

  let body: ReactNode;

  if (kind === "duo") {
    // Складной корпус раскрытой книжкой: видимый сгиб посередине и второй, внешний
    // модуль камеры (обложка-экран) — этого нет ни у одной «обычной» модели.
    const r = 2.5;
    body = (
      <>
        <rect x="0.6" y="4" width="26.8" height="41.6" rx="6.5" fill={fill} stroke="#FFF3E6" strokeOpacity="0.35" strokeWidth="1" />
        <line x1="14" y1="5.4" x2="14" y2="44.2" stroke="#140E12" strokeOpacity="0.4" strokeWidth="1.6" />
        <line x1="12.3" y1="5.4" x2="12.3" y2="44.2" stroke="#FFF3E6" strokeOpacity="0.22" strokeWidth="0.6" />
        <line x1="15.7" y1="5.4" x2="15.7" y2="44.2" stroke="#FFF3E6" strokeOpacity="0.22" strokeWidth="0.6" />
        <rect x="2.4" y="6" width="8.8" height="13.6" rx="4" fill="#140E12" fillOpacity="0.24" stroke="#FFF3E6" strokeOpacity="0.3" strokeWidth="0.7" />
        {lens(5.4, 9.6, r)}
        {lens(5.4, 14.8, r)}
        <rect x="18.4" y="7.4" width="6" height="4.6" rx="2.3" fill="#140E12" fillOpacity="0.3" stroke="#FFF3E6" strokeOpacity="0.3" strokeWidth="0.6" />
        {homeRing(38.4, 2.4)}
      </>
    );
  } else if (kind === "modern_pro" || kind === "modern_plain" || kind === "modern_plain_16" || kind === "modern_air" || kind === "modern_e") {
    const lenses = kind === "modern_pro" ? 3 : kind === "modern_air" || kind === "modern_e" ? 1 : 2;
    const vertical16 = kind === "modern_plain_16";
    const r = 2.6;
    const camBlock = vertical16 ? (
      <rect x="3.6" y="2.8" width="9.4" height="16" rx="4.6" fill="#140E12" fillOpacity="0.22" />
    ) : (
      <rect x="2.6" y="2.6" width={lenses === 1 ? 12 : 16} height={lenses === 1 ? 12 : 16} rx="4" fill="#140E12" fillOpacity="0.22" stroke="#FFF3E6" strokeOpacity="0.3" strokeWidth="0.8" />
    );
    const lensesSvg =
      lenses === 1 ? lens(8.5, 8.5, r + 0.4) : lenses === 3 ? [lens(7.2, 7.2, r), lens(7.2, 14.2, r), lens(13.6, 10.7, r)] : vertical16 ? [lens(8.3, 7.2, r), lens(8.3, 14, r)] : [lens(7.2, 7.4, r), lens(13.4, 13.6, r)];
    body = (
      <>
        <rect x="0.8" y="0.8" width="26.4" height="48.4" rx="6" fill={fill} stroke="#FFF3E6" strokeOpacity="0.35" strokeWidth="1" />
        {notch}
        {camBlock}
        {lensesSvg}
        {homeRing(32, 3.2)}
      </>
    );
  } else if (kind === "classic_pro" || kind === "classic_plain") {
    const lenses = kind === "classic_pro" ? 3 : 2;
    const r = 2.6;
    const lensesSvg = lenses === 3 ? [lens(7.2, 7.2, r), lens(7.2, 14.2, r), lens(13.6, 10.7, r)] : [lens(7.2, 7.4, r), lens(13.4, 13.6, r)];
    body = (
      <>
        <rect x="0.8" y="0.8" width="26.4" height="48.4" rx="5.4" fill={fill} stroke="#FFF3E6" strokeOpacity="0.35" strokeWidth="1" />
        {notch}
        <rect x="2.6" y="2.6" width="16" height="16" rx="4" fill="#140E12" fillOpacity="0.22" stroke="#FFF3E6" strokeOpacity="0.3" strokeWidth="0.8" />
        {lensesSvg}
        {homeRing(32, 3.2)}
      </>
    );
  } else if (kind === "x_era") {
    // X/XS/XS Max: без квадратного модуля — две линзы на узкой вертикальной «таблетке»,
    // характерной для первого двухкамерного стеклянного корпуса (2017–2018).
    const r = 2.5;
    body = (
      <>
        <rect x="0.8" y="0.8" width="26.4" height="48.4" rx="5" fill={fill} stroke="#FFF3E6" strokeOpacity="0.35" strokeWidth="1" />
        {notch}
        <rect x="5.6" y="3.4" width="7.4" height="13.6" rx="3.6" fill="#140E12" fillOpacity="0.22" stroke="#FFF3E6" strokeOpacity="0.25" strokeWidth="0.5" />
        {lens(9.3, 7, r - 0.1)}
        {lens(9.3, 13.4, r - 0.1)}
        {homeRing(32, 3.2)}
      </>
    );
  } else if (kind === "xr") {
    // XR: одна линза прямо на стекле, без модуля-подложки вовсе.
    body = (
      <>
        <rect x="0.8" y="0.8" width="26.4" height="48.4" rx="5" fill={fill} stroke="#FFF3E6" strokeOpacity="0.35" strokeWidth="1" />
        {notch}
        {lens(8.4, 7.6, 3.1)}
        {homeRing(32, 3.2)}
      </>
    );
  } else if (kind === "se_legacy") {
    // SE 2/3 поколения: корпус как у iPhone 8 (есть кнопка Home), одна линза без чёлки.
    body = (
      <>
        <rect x="0.8" y="0.8" width="26.4" height="48.4" rx="5.5" fill={fill} stroke="#FFF3E6" strokeOpacity="0.35" strokeWidth="1" />
        {lens(7.4, 6.4, 2.4)}
        {homeRing(43.4, 4)}
      </>
    );
  } else {
    // legacy_home — 8 / 8 Plus: без чёлки, одна круглая линза со вспышкой рядом, крупная кнопка Home.
    body = (
      <>
        <rect x="0.8" y="0.8" width="26.4" height="48.4" rx="5.5" fill={fill} stroke="#FFF3E6" strokeOpacity="0.35" strokeWidth="1" />
        {lens(7.6, 6.6, 2.6)}
        <circle cx="12.4" cy="6.6" r="1" fill="#FFF3E6" fillOpacity="0.65" />
        {homeRing(43.4, 4)}
      </>
    );
  }

  return (
    <svg className="phone-glyph" width={w} height={h} viewBox="0 0 28 50" aria-hidden="true" style={{ opacity: muted ? 0.5 : 1 }}>
      {defs}
      {body}
    </svg>
  );
}
