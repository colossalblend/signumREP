// Маленький рисованный iPhone (вид сзади): число камер и форма блока зависят от модели.
// Нужен, чтобы список моделей читался глазами, а не только текстом.

import { useId } from "react";

type Kind = { lenses: 1 | 2 | 3; square: boolean; vertical: boolean; finish: string };

const FINISHES = ["#FF8A3D", "#FF5D86", "#C4F03A", "#FFC83D", "#D886C4", "#8FB8FF"];

function kindOf(model: string): Kind {
  const m = model.toLowerCase();
  const pro = m.includes("pro");
  const gen = Number(/iphone (\d+)/.exec(m)?.[1] ?? 0);
  // Складной iPhone Duo (сентябрь 2026) не содержит номер поколения в названии —
  // без этой проверки gen=0 попадал бы в ветку для самых старых моделей (круглый блок
  // без квадратной подложки) и рисовался неверно. У Duo двойная камера, как у топовых
  // «обычных» (не Pro) моделей.
  const duo = m.includes("duo");
  // Одна камера: SE, XR, модели «e» (16e, 17e…) и Air.
  const eModel = /iphone \d+e\b/.test(m);
  const single = m.includes(" se") || m.includes("xr") || eModel || m.includes("air");
  const lenses: 1 | 2 | 3 = pro ? 3 : single ? 1 : 2;
  // Вертикальный блок камер: XS, а также 16 и 16 Plus.
  const vertical = (m.includes("xs") || (gen === 16 && !pro && !eModel)) && lenses === 2;
  const square = duo || gen >= 11 || pro;
  const finish = FINISHES[(gen + (pro ? 2 : 0) + m.length) % FINISHES.length];
  return { lenses, square, vertical, finish };
}

export function PhoneGlyph({ model, size = 40, muted = false }: { model: string; size?: number; muted?: boolean }) {
  const uid = useId().replace(/:/g, "");
  const k = kindOf(model);
  const w = size * 0.56;
  const h = size;
  const lens = (cx: number, cy: number, r: number) => (
    <g key={`${cx}-${cy}`}>
      <circle cx={cx} cy={cy} r={r} fill="#1A1216" />
      <circle cx={cx} cy={cy} r={r * 0.55} fill="#3A2A34" />
      <circle cx={cx - r * 0.25} cy={cy - r * 0.3} r={r * 0.2} fill="#fff" opacity="0.55" />
    </g>
  );
  const lenses = () => {
    const r = 2.6;
    if (k.lenses === 1) return [lens(8.5, 8.5, r + 0.4)];
    if (k.lenses === 3) return [lens(7.2, 7.2, r), lens(7.2, 14.2, r), lens(13.6, 10.7, r)];
    return k.vertical ? [lens(8.3, 7.2, r), lens(8.3, 14, r)] : [lens(7.2, 7.4, r), lens(13.4, 13.6, r)];
  };
  return (
    <svg className="phone-glyph" width={w} height={h} viewBox="0 0 28 50" aria-hidden="true" style={{ opacity: muted ? 0.5 : 1 }}>
      <defs>
        <linearGradient id={`pg-${uid}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={k.finish} stopOpacity="0.95" />
          <stop offset="1" stopColor={k.finish} stopOpacity="0.55" />
        </linearGradient>
      </defs>
      <rect x="0.8" y="0.8" width="26.4" height="48.4" rx="6" fill={`url(#pg-${uid})`} stroke="#FFF3E6" strokeOpacity="0.35" strokeWidth="1" />
      <path d="M4 3.5 Q4 2 6 2 H14" stroke="#fff" strokeOpacity="0.45" strokeWidth="1.2" fill="none" strokeLinecap="round" />
      {k.square ? (
        <rect x="2.6" y="2.6" width={k.lenses === 1 ? 12 : 16} height={k.lenses === 1 ? 12 : 16} rx="4" fill="#140E12" fillOpacity="0.22" stroke="#FFF3E6" strokeOpacity="0.3" strokeWidth="0.8" />
      ) : (
        <rect x="3.6" y="2.8" width="9.4" height={k.lenses === 1 ? 11.4 : 16} rx="4.6" fill="#140E12" fillOpacity="0.22" />
      )}
      {lenses()}
      <circle cx="14" cy="32" r="3.2" fill="none" stroke="#FFF3E6" strokeOpacity="0.4" strokeWidth="1" />
    </svg>
  );
}
