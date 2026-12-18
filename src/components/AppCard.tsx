import { ArrowUpRight, Check, QrCode, RotateCcw, Star, Store } from "lucide-react";
import { memo, useState } from "react";
import { resolveAppActivation } from "../lib/activation";
import { formatCatalogCardVersion } from "../lib/format";
import type { CatalogApp } from "../types";
import "../styles/polish.css";

const badgeStyles: Record<string, string> = {
  store: "border-emerald-400/20 bg-emerald-400/10 text-emerald-300",
  restore: "border-amber-400/20 bg-amber-400/10 text-amber-300",
};
const badgeLabels: Record<string, string> = { store: "App Store", restore: "Из покупок" };

// Callbacks take the app so the parent can hand over stable references — with
// fresh arrow functions per render `memo` would never skip anything, and every
// click in multi-select mode re-rendered the whole catalog.
function AppCard(
  { app, onClick, dataTour, favorite, onToggleFavorite, selectable, selected }: {
    app: CatalogApp;
    onClick: (app: CatalogApp) => void;
    dataTour?: string;
    favorite?: boolean;
    onToggleFavorite?: (app: CatalogApp) => void;
    selectable?: boolean;
    selected?: boolean;
  },
) {
  const badge = app.in_store ? "store" : "restore";
  const BadgeIcon = badge === "store" ? Store : RotateCcw;
  const hasActivation = !!resolveAppActivation(app.activation);
  const version = formatCatalogCardVersion(app);
  // Битая ссылка на иконку показывала значок «нет картинки» прямо на карточке.
  const [brokenIcon, setBrokenIcon] = useState("");
  const iconUrl = app.icon_url?.trim() ?? "";
  const showIcon = !!iconUrl && brokenIcon !== iconUrl;

  return (
    <div className="panel app-card cv-card catalog-card group">
      <div className="flex items-start justify-between gap-3">
        <div className="h-16 w-16 shrink-0 overflow-hidden rounded-2xl ring-1 ring-black/10">
          {showIcon ? (
            <img
              key={iconUrl}
              src={iconUrl}
              alt=""
              draggable={false}
              loading="lazy"
              decoding="async"
              onError={() => setBrokenIcon(iconUrl)}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="grid h-full place-items-center bg-brand-600 text-2xl font-semibold text-white">{app.title.slice(0, 1)}</div>
          )}
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-2 py-1 text-xs font-medium ${badgeStyles[badge]}`}>
            <BadgeIcon size={11} />{badgeLabels[badge]}
          </span>
          {hasActivation && (
            <span className="inline-flex items-center gap-1 whitespace-nowrap px-2 py-1 text-xs font-medium text-muted">
              <QrCode size={11} />Активация
            </span>
          )}
        </div>
      </div>

      <div className="mt-4 pb-10">
        <h3 className="line-clamp-2 break-words text-base font-semibold leading-5 text-theme">{app.title}</h3>
        <p className="mt-1 text-xs tabular-nums text-muted">{version}</p>
      </div>
      <button
        type="button"
        className="catalog-open absolute inset-0"
        data-tour={dataTour}
        aria-label={`${app.title}, ${version}, ${badgeLabels[badge]}${hasActivation ? ", Активация" : ""}`}
        aria-pressed={selectable ? !!selected : undefined}
        onClick={() => onClick(app)}
      />
      {onToggleFavorite && (
        <button
          type="button"
          aria-pressed={!!favorite}
          aria-label={favorite ? "Убрать из избранного" : "В избранное"}
          onClick={() => onToggleFavorite(app)}
          title={favorite ? "Убрать из избранного" : "В избранное"}
          className={`card-corner-btn absolute bottom-4 left-4 ${favorite ? "bg-amber-400/15 text-amber-300" : "text-slate-500 hover:bg-amber-400/15 hover:text-amber-300"}`}
        >
          <Star size={15} className={favorite ? "fill-amber-300" : ""} />
        </button>
      )}
      <div className="pointer-events-none absolute bottom-4 right-4" aria-hidden>
        {selectable ? (
          <span className={`card-corner-btn ${selected ? "bg-brand-500 text-white" : "bg-white/[0.055] text-slate-500"}`}>
            {selected ? <Check size={15} /> : <span className="h-3.5 w-3.5 rounded border border-current" />}
          </span>
        ) : (
          <span className="card-corner-btn bg-white/[0.055] text-brand-300 group-hover:bg-brand-500 group-hover:text-white group-focus-visible:bg-brand-500 group-focus-visible:text-white"><ArrowUpRight size={15} className="transition-transform duration-200 group-hover:-translate-y-px group-hover:translate-x-px" /></span>
        )}
      </div>
    </div>
  );
}

export default memo(AppCard);
