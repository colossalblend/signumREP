// Регион аккаунта: маленький «флажок» из полос (SVG, без эмодзи) + код страны.

import { stableHue } from "../../../lib/format";
import { storefrontLabel } from "../../../lib/labels";
import "./seller.css";

type Stripes = { dir: "h" | "v"; colors: string[] };

const FLAGS: Record<string, Stripes> = {
  RU: { dir: "h", colors: ["#F4F1EC", "#1C57C9", "#D9262E"] },
  US: { dir: "h", colors: ["#B5232F", "#F4F1EC", "#B5232F", "#F4F1EC", "#B5232F"] },
  TR: { dir: "h", colors: ["#E30A17"] },
  KZ: { dir: "h", colors: ["#00AFCA"] },
  AM: { dir: "h", colors: ["#D90012", "#0033A0", "#F2A800"] },
  GE: { dir: "h", colors: ["#F4F1EC"] },
  AE: { dir: "h", colors: ["#00732F", "#F4F1EC", "#1E1418"] },
  DE: { dir: "h", colors: ["#1E1418", "#DD0000", "#FFCE00"] },
  FR: { dir: "v", colors: ["#0055A4", "#F4F1EC", "#EF4135"] },
  IT: { dir: "v", colors: ["#009246", "#F4F1EC", "#CE2B37"] },
  UA: { dir: "h", colors: ["#0057B7", "#FFD700"] },
  BY: { dir: "h", colors: ["#C8313E", "#C8313E", "#4AA657"] },
};

function Flag({ code }: { code: string }) {
  const f = FLAGS[code] ?? { dir: "h", colors: [`hsl(${stableHue(code)} 62% 52%)`, `hsl(${(stableHue(code) + 40) % 360} 62% 40%)`] };
  const n = f.colors.length;
  return (
    <svg className="sp-flag" viewBox="0 0 18 12" aria-hidden="true">
      <defs>
        <clipPath id={`sf-${code}`}>
          <rect width="18" height="12" rx="2.6" />
        </clipPath>
      </defs>
      <g clipPath={`url(#sf-${code})`}>
        {f.colors.map((c, i) =>
          f.dir === "h" ? <rect key={i} x="0" y={(12 / n) * i} width="18" height={12 / n + 0.05} fill={c} /> : <rect key={i} x={(18 / n) * i} y="0" width={18 / n + 0.05} height="12" fill={c} />,
        )}
        {code === "US" && <rect x="0" y="0" width="8" height="6.6" fill="#2A3D8F" />}
        {code === "TR" && <circle cx="7" cy="6" r="3" fill="#F4F1EC" />}
        {code === "TR" && <circle cx="7.9" cy="6" r="2.4" fill="#E30A17" />}
        {code === "KZ" && <circle cx="9" cy="5.6" r="2.4" fill="#FEC50C" />}
        {code === "GE" && <path d="M7.6 0h2.8v12H7.6zM0 4.6h18v2.8H0z" fill="#E8112D" />}
        {code === "AE" && <rect x="0" y="0" width="4.6" height="12" fill="#D9262E" />}
      </g>
      <rect width="18" height="12" rx="2.6" fill="none" stroke="rgb(0 0 0 / 0.18)" strokeWidth="0.6" />
    </svg>
  );
}

export function StorefrontBadge({ code, full = false }: { code: string; full?: boolean }) {
  const c = (code || "??").toUpperCase();
  return (
    <span className="sp-region" title={storefrontLabel(c)}>
      <Flag code={c} />
      <span>{full ? storefrontLabel(c) : c}</span>
    </span>
  );
}
