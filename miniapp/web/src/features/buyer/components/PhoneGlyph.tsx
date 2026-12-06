// Маленький iPhone (вид сзади) для списка моделей, карточки устройства и чека.
// Задача — чтобы модели различались ГЛАЗАМИ: по форме корпуса, блоку камер и цвету.
//
// Геометрия и признаки взяты из описаний Apple (support.apple.com/ru-ru/108044):
//   duo            — складной iPhone Duo В СЛОЖЕННОМ ВИДЕ: шарнирная кромка вдоль
//                    левого торца, сквозное плато с 2 линзами и вспышкой справа
//   modern_pro     — 17/18 Pro и Pro Max: площадка камер ВО ВСЮ ШИРИНУ, 3 линзы
//                    треугольником слева, микрофон, LiDAR и вспышка справа
//   modern_plain   — 17: вертикальная пилюля, 2 линзы друг под другом
//   modern_plain_16— 16/16 Plus: та же вертикальная пара линз
//   modern_air     — iPhone Air: тонкая сквозная площадка, одна линза и вспышка
//   modern_e       — 16e/17e: одна линза прямо на стекле, без подложки
//   classic_pro    — 11–16 Pro(Max): квадратный модуль, 3 линзы треугольником
//   classic_plain  — 11–15 (не Pro): квадратный модуль, 2 линзы по диагонали
//   x_era          — X/XS/XS Max: узкая вертикальная пилюля на 2 линзы
//   xr             — XR: одна линза прямо на стекле
//   se_legacy      — SE 2/3: корпус эпохи 8, одна линза
//   legacy_home    — 8/8 Plus: одна линза и вспышка рядом
//
// Пропорции: корпус 40×86 в поле 48×92 — это 1:2.15 при реальных 1:2.167 (19.5:9).
// Для корпусов эпохи iPhone 8 (8, 8 Plus, SE 2/3) — 40×82 и меньшее скругление.
//
// Сквозное плато (17/18 Pro, Air, Duo) рисуется ВНУТРИ рамки с зазором 1.05 под
// металл, а его верхние углы повторяют скругление корпуса. Иначе контур плато
// пересекает контур корпуса и в углах появляются «уши».
//
// Цвет корпуса — настоящая расцветка поколения, а не случайный оттенок.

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

/** Корпус: основной цвет, цвет в тени и металл рамки. */
interface Tone {
  a: string;
  b: string;
  rail: string;
}

const SILVER: Tone = { a: "#DCDEE1", b: "#A9ADB4", rail: "#F2F3F5" };

// Порядок важен: более частные правила идут раньше общих.
const TONES: Array<[RegExp, Tone]> = [
  // Складной — «Ночное небо», титан
  [/duo/, { a: "#39445E", b: "#1B2233", rail: "#9FAAC6" }],
  // 18 Pro / Pro Max — «Бургундский»
  [/iphone 18 pro/, { a: "#7C2F44", b: "#461724", rail: "#CB91A2" }],
  // 17e — белый
  [/iphone 17e/, { a: "#EFEAE7", b: "#C7C0BB", rail: "#FFFFFF" }],
  // 17 Pro / Pro Max — «Космический оранжевый»
  [/iphone 17 pro/, { a: "#E8702F", b: "#B14318", rail: "#FFB184" }],
  // Air — светлое золото / серебро
  [/iphone air/, { a: "#DBE1E7", b: "#A6B1BC", rail: "#F3F6F9" }],
  // 17 — «Туманно-голубой»
  [/iphone 17/, { a: "#B9CEDC", b: "#89A5B8", rail: "#E2EDF4" }],
  // 16e — чёрный
  [/iphone 16e/, { a: "#3C3C3F", b: "#1B1B1D", rail: "#8E8E93" }],
  // 16 Pro / Pro Max — «Пустынный титан»
  [/iphone 16 pro/, { a: "#C5AA90", b: "#8C735E", rail: "#E7D4BF" }],
  // 16 / 16 Plus — «Ультрамарин»
  [/iphone 16/, { a: "#5F70D2", b: "#343F9B", rail: "#AAB4F3" }],
  // 15 Pro / Pro Max — «Натуральный титан»
  [/iphone 15 pro/, { a: "#B8B3AB", b: "#827D75", rail: "#DBD7D0" }],
  // 15 / 15 Plus — розовый
  [/iphone 15/, { a: "#F3D0D3", b: "#D2A2A7", rail: "#FCE7E9" }],
  // 14 Pro / Pro Max — «Тёмно-фиолетовый»
  [/iphone 14 pro/, { a: "#6C6078", b: "#3E3547", rail: "#B1A4BE" }],
  // 14 / 14 Plus — голубой
  [/iphone 14/, { a: "#A8C1DF", b: "#7495B9", rail: "#D4E3F3" }],
  // 13 Pro / Pro Max — «Небесно-голубой»
  [/iphone 13 pro/, { a: "#9CB6CF", b: "#6D8CA8", rail: "#CADDEC" }],
  // 13 / 13 mini — «Тёмная ночь»
  [/iphone 13/, { a: "#2F3845", b: "#161B24", rail: "#8C97A7" }],
  // 12 Pro / Pro Max — «Тихоокеанский синий»
  [/iphone 12 pro/, { a: "#406E87", b: "#214458", rail: "#90C1D7" }],
  // 12 / 12 mini — зелёный
  [/iphone 12/, { a: "#CAE1C5", b: "#9ABD95", rail: "#E5F2E2" }],
  // SE 3 — «Сияющая звезда»
  [/se\s*\(3/, { a: "#EEE8DF", b: "#CDC5B8", rail: "#FFFDF8" }],
  // 11 Pro / Pro Max — «Тёмно-зелёный»
  [/iphone 11 pro/, { a: "#4F5C51", b: "#2D3832", rail: "#9CABA0" }],
  // 11 — жёлтый
  [/iphone 11/, { a: "#F7DF8B", b: "#D4B759", rail: "#FCF0C3" }],
  // SE 2 — красный
  [/se\s*\(2/, { a: "#D83940", b: "#9A1E25", rail: "#F18B90" }],
  // XS / XS Max — золотой
  [/iphone xs/, { a: "#E9D4B5", b: "#C1A781", rail: "#F7EAD5" }],
  // XR — коралловый
  [/iphone xr/, { a: "#F18B6F", b: "#C45841", rail: "#FAB9A8" }],
  // X — серебристый
  [/iphone x/, SILVER],
  // 8 / 8 Plus — «Серый космос»
  [/iphone 8/, { a: "#5B5B5F", b: "#313134", rail: "#9B9B9F" }],
];

function kindOf(model: string): Kind {
  const m = model.toLowerCase();
  const pro = m.includes("pro");
  const gen = Number(/iphone (\d+)/.exec(m)?.[1] ?? 0);
  const duo = m.includes("duo");
  const air = /\biphone air\b/.test(m);
  const eModel = /iphone \d+e\b/.test(m);
  const se = /\bse\b/.test(m) || m.includes(" se");
  const xr = m.includes("xr");
  const xs = m.includes("xs");
  const xPlain = /\biphone x\b/.test(m) && !xs && !xr;

  if (duo) return "duo";
  if (air) return "modern_air";
  if (se && gen === 0) return "se_legacy";
  if (xs || xPlain) return "x_era";
  if (xr) return "xr";
  if (gen === 8) return "legacy_home";
  if (eModel) return gen >= 16 ? "modern_e" : "classic_plain";
  // Сквозное плато во всю ширину появилось только в 17 Pro. У 16 Pro — квадратный
  // модуль эпохи 15 Pro, поэтому он идёт в classic_pro.
  if (gen >= 17) return pro ? "modern_pro" : "modern_plain";
  if (gen === 16) return pro ? "classic_pro" : "modern_plain_16";
  if (gen >= 11) return pro ? "classic_pro" : "classic_plain";
  return "classic_plain";
}

function toneOf(model: string): Tone {
  const m = model.toLowerCase();
  for (const [re, tone] of TONES) if (re.test(m)) return tone;
  return SILVER;
}

/** Прямоугольник с индивидуальным радиусом каждого угла: [tl, tr, br, bl]. */
function roundedPath(
  x: number,
  y: number,
  w: number,
  h: number,
  [tl, tr, br, bl]: [number, number, number, number],
): string {
  return [
    `M ${x + tl} ${y}`,
    `H ${x + w - tr}`,
    `A ${tr} ${tr} 0 0 1 ${x + w} ${y + tr}`,
    `V ${y + h - br}`,
    `A ${br} ${br} 0 0 1 ${x + w - br} ${y + h}`,
    `H ${x + bl}`,
    `A ${bl} ${bl} 0 0 1 ${x} ${y + h - bl}`,
    `V ${y + tl}`,
    `A ${tl} ${tl} 0 0 1 ${x + tl} ${y}`,
    "Z",
  ].join(" ");
}

export function PhoneGlyph({ model, size = 40, muted = false }: { model: string; size?: number; muted?: boolean }) {
  const uid = useId().replace(/:/g, "");
  const kind = kindOf(model);
  const t = toneOf(model);

  const h = size;
  const w = size * (48 / 92);

  const bodyFill = `url(#pgb-${uid})`;
  const glossFill = `url(#pgg-${uid})`;
  const pupilFill = `url(#pgp-${uid})`;

  // Корпус эпохи iPhone 8 заметно «толще» и с более мягкими гранями.
  const legacy = kind === "se_legacy" || kind === "legacy_home";
  const bodyY = legacy ? 5 : 3;
  const bodyH = legacy ? 82 : 86;
  const bodyR = legacy ? 9.5 : kind === "x_era" || kind === "xr" ? 11 : 12;

  // Зазор между контуром корпуса и сквозным плато: место под металлическую рамку.
  const INSET = 1.05;
  const plateauX = 4 + INSET;
  const plateauW = 40 - INSET * 2;
  const plateauY = bodyY + INSET;
  const plateauTopR = bodyR - INSET;

  const defs = (
    <defs>
      <linearGradient id={`pgb-${uid}`} x1="0.1" y1="0" x2="0.9" y2="1">
        <stop offset="0" stopColor={t.a} />
        <stop offset="0.55" stopColor={t.a} />
        <stop offset="1" stopColor={t.b} />
      </linearGradient>
      <linearGradient id={`pgg-${uid}`} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#fff" stopOpacity="0.34" />
        <stop offset="0.42" stopColor="#fff" stopOpacity="0.06" />
        <stop offset="0.43" stopColor="#fff" stopOpacity="0" />
      </linearGradient>
      <radialGradient id={`pgp-${uid}`} cx="0.36" cy="0.3" r="0.8">
        <stop offset="0" stopColor="#38435A" />
        <stop offset="1" stopColor="#090B11" />
      </radialGradient>
    </defs>
  );

  /** Линза: колодец, металлическое кольцо, стеклянный зрачок и блик. */
  const lens = (cx: number, cy: number, r: number) => (
    <g key={`l-${cx}-${cy}`}>
      <circle cx={cx} cy={cy} r={r} fill="#0B0C10" />
      <circle cx={cx} cy={cy} r={r - r * 0.11} fill="none" stroke={t.rail} strokeOpacity="0.45" strokeWidth={r * 0.2} />
      <circle cx={cx} cy={cy} r={r * 0.54} fill={pupilFill} />
      <circle cx={cx - r * 0.24} cy={cy - r * 0.28} r={r * 0.16} fill="#fff" fillOpacity="0.8" />
    </g>
  );

  const flash = (cx: number, cy: number, r = 1.9) => (
    <g key={`f-${cx}-${cy}`}>
      <circle cx={cx} cy={cy} r={r} fill="#FFF4D8" fillOpacity="0.92" />
      <circle cx={cx} cy={cy} r={r} fill="none" stroke="#1A1A1E" strokeOpacity="0.35" strokeWidth="0.5" />
    </g>
  );

  const lidar = (cx: number, cy: number, r = 1.8) => (
    <circle key={`d-${cx}-${cy}`} cx={cx} cy={cy} r={r} fill="#15171D" stroke={t.rail} strokeOpacity="0.4" strokeWidth="0.5" />
  );

  /** Микрофон рядом со вспышкой — маленькая точка, добавляет масштаб плато. */
  const mic = (cx: number, cy: number) => (
    <circle key={`m-${cx}-${cy}`} cx={cx} cy={cy} r="0.75" fill="#0E1016" fillOpacity="0.75" />
  );

  /** Подложка блока камер (стекло поверх корпуса) — для квадратных модулей. */
  const plate = (x: number, y: number, pw: number, ph: number, r: number) => (
    <g key={`p-${x}-${y}`}>
      <rect x={x} y={y} width={pw} height={ph} rx={r} fill="#101117" fillOpacity="0.26" />
      <rect x={x} y={y} width={pw} height={ph} rx={r} fill="none" stroke={t.rail} strokeOpacity="0.42" strokeWidth="0.8" />
    </g>
  );

  /**
   * Сквозная площадка камер (17/18 Pro, Air, Duo). Верхние углы повторяют
   * скругление корпуса, нижние свои. Нижняя кромка — тень от того, что
   * площадка приподнята над задней крышкой.
   */
  const plateau = (x: number, y: number, pw: number, ph: number, r: [number, number, number, number]) => {
    const d = roundedPath(x, y, pw, ph, r);
    return (
      <g key={`pl-${x}-${y}`}>
        <path d={d} fill="#101117" fillOpacity="0.24" />
        <path d={d} fill="none" stroke={t.rail} strokeOpacity="0.4" strokeWidth="0.75" />
        <path
          d={`M ${x + 3} ${y + ph + 0.85} H ${x + pw - 3}`}
          stroke="#05060A"
          strokeOpacity="0.2"
          strokeWidth="0.9"
          strokeLinecap="round"
        />
      </g>
    );
  };

  const shell = (
    <>
      <rect x="4" y={bodyY} width="40" height={bodyH} rx={bodyR} fill={bodyFill} />
      <rect
        x="4"
        y={bodyY}
        width="40"
        height={bodyH}
        rx={bodyR}
        fill="none"
        stroke={t.rail}
        strokeOpacity="0.55"
        strokeWidth="1.1"
      />
    </>
  );

  const gloss = (
    <rect x="4" y={bodyY} width="40" height={bodyH} rx={bodyR} fill={glossFill} pointerEvents="none" />
  );

  /** Кнопки на торцах — качелька громкости слева, питание справа. */
  const buttons = (
    <g fill={t.rail} fillOpacity="0.55">
      <rect x="2.7" y={bodyY + 22} width="1.7" height="9" rx="0.85" />
      <rect x="2.7" y={bodyY + 33} width="1.7" height="9" rx="0.85" />
      <rect x="43.6" y={bodyY + 26} width="1.7" height="14" rx="0.85" />
    </g>
  );

  let cam: ReactNode;

  if (kind === "duo") {
    // Складной показан СЛОЖЕННЫМ: разложенный аппарат в вертикальное поле глифа
    // не помещается — створки получаются 1:4 и выглядят сплющенными.
    // Сзади видно: шарнирная кромка вдоль левого торца и сквозное плато
    // с двумя камерами (Ultra Wide + Fusion) и вспышкой справа.
    const hingeW = 4.4;
    const hingeX = 4 + INSET;
    const py = plateauY;
    const ph = 19;
    cam = (
      <>
        <g>
          <path
            d={roundedPath(hingeX, bodyY + 0.9, hingeW, bodyH - 1.8, [bodyR - 0.9, 1.6, 1.6, bodyR - 0.9])}
            fill="#0B0D14"
            fillOpacity="0.2"
          />
          <line
            x1={hingeX + hingeW}
            y1={bodyY + 4}
            x2={hingeX + hingeW}
            y2={bodyY + bodyH - 4}
            stroke={t.rail}
            strokeOpacity="0.3"
            strokeWidth="0.7"
          />
          {/* накладки петли сверху и снизу */}
          <rect x={hingeX + 0.9} y={bodyY + 12} width={hingeW - 1.8} height="18" rx="1.2" fill={t.rail} fillOpacity="0.22" />
          <rect x={hingeX + 0.9} y={bodyY + 56} width={hingeW - 1.8} height="18" rx="1.2" fill={t.rail} fillOpacity="0.22" />
        </g>
        {plateau(hingeX + hingeW + 0.6, py, plateauW - hingeW - 0.6, ph, [6.5, plateauTopR, 7, 7])}
        {lens(18.4, py + 9.5, 4.1)}
        {lens(27.8, py + 9.5, 4.1)}
        {mic(35.2, py + 5.6)}
        {flash(35.4, py + 10.4, 1.85)}
      </>
    );
  } else if (kind === "modern_pro") {
    // Сквозная площадка во всю ширину — главный внешний признак 17/18 Pro.
    // Линзы треугольником СЛЕВА, справа — микрофон, вспышка и LiDAR.
    const py = plateauY;
    const ph = 21;
    cam = (
      <>
        {plateau(plateauX, py, plateauW, ph, [plateauTopR, plateauTopR, 7, 7])}
        {lens(12.9, py + 6.9, 4)}
        {lens(12.9, py + 14.6, 4)}
        {lens(20.9, py + 10.75, 4)}
        {flash(35.6, py + 6.4, 1.85)}
        {mic(35.6, py + 10.6)}
        {lidar(35.6, py + 14.6, 1.75)}
      </>
    );
  } else if (kind === "modern_plain" || kind === "modern_plain_16") {
    cam = (
      <>
        {plate(8.5, bodyY + 3, 12.5, 24, 6.25)}
        {lens(14.75, bodyY + 10, 4)}
        {lens(14.75, bodyY + 20, 4)}
      </>
    );
  } else if (kind === "modern_air") {
    const py = plateauY;
    const ph = 15.5;
    cam = (
      <>
        {plateau(plateauX, py, plateauW, ph, [plateauTopR, plateauTopR, 6.5, 6.5])}
        {lens(13.2, py + 7.75, 4.1)}
        {mic(21.4, py + 7.75)}
        {flash(27.2, py + 7.75, 1.85)}
      </>
    );
  } else if (kind === "modern_e") {
    cam = (
      <>
        {lens(13, bodyY + 10, 4.4)}
        {flash(21, bodyY + 7, 1.7)}
      </>
    );
  } else if (kind === "classic_pro") {
    cam = (
      <>
        {plate(7, bodyY + 3, 22, 22, 7)}
        {lens(13.6, bodyY + 9.6, 4.1)}
        {lens(13.6, bodyY + 18.4, 4.1)}
        {lens(22.6, bodyY + 14, 4.1)}
        {flash(22.6, bodyY + 6.4, 1.7)}
      </>
    );
  } else if (kind === "classic_plain") {
    cam = (
      <>
        {plate(7, bodyY + 3, 19, 19, 6.5)}
        {lens(12.9, bodyY + 8.9, 3.9)}
        {lens(20.1, bodyY + 16.1, 3.9)}
        {flash(20.1, bodyY + 8.4, 1.6)}
      </>
    );
  } else if (kind === "x_era") {
    cam = (
      <>
        {plate(8.5, bodyY + 3, 13, 24, 6.5)}
        {lens(15, bodyY + 10, 4.1)}
        {lens(15, bodyY + 20, 4.1)}
      </>
    );
  } else if (kind === "xr") {
    cam = (
      <>
        {lens(13.5, bodyY + 10, 4.4)}
        {flash(21.5, bodyY + 7.5, 1.7)}
      </>
    );
  } else if (kind === "se_legacy") {
    cam = <>{lens(12.5, bodyY + 9, 3.6)}</>;
  } else {
    // legacy_home — 8 / 8 Plus: линза и вспышка рядом.
    cam = (
      <>
        {lens(12.5, bodyY + 9, 3.8)}
        {flash(20.5, bodyY + 9, 1.6)}
      </>
    );
  }

  return (
    <svg
      className="phone-glyph"
      width={w}
      height={h}
      viewBox="0 0 48 92"
      fill="none"
      aria-hidden="true"
      style={{ opacity: muted ? 0.5 : 1 }}
    >
      {defs}
      {buttons}
      {shell}
      {cam}
      {gloss}
    </svg>
  );
}
