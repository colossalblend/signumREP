import { ArrowUpRight, Check, PackageOpen, QrCode, RotateCcw, Star, Store, X } from "lucide-react";
import { memo, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { resolveAppActivation } from "../lib/activation";
import CachedImage from "./CachedImage";
import { formatCatalogCardVersion } from "../lib/format";
import { lightCard } from "../lib/cardMotion";
import type { CatalogApp } from "../types";
import "../styles/polish.css";
import "./AccountActions.css";

const badgeStyles: Record<string, string> = {
  store: "border-emerald-400/20 bg-emerald-400/10 text-emerald-300",
  restore: "border-amber-400/20 bg-amber-400/10 text-amber-300",
};
const badgeLabels: Record<string, string> = { store: "App Store", restore: "Из покупок" };

// Callbacks take the app so the parent can hand over stable references — with
// fresh arrow functions per render `memo` would never skip anything, and every
// click in multi-select mode re-rendered the whole catalog.
function AppCard(
  { app, onClick, dataTour, favorite, onToggleFavorite, selectable, selected, onOpen, onPreview }: {
    app: CatalogApp;
    onClick: (app: CatalogApp, card: HTMLElement) => void;
    onOpen?: (app: CatalogApp, card: HTMLElement) => void;
    onPreview?: (app: CatalogApp | null) => void;
    dataTour?: string;
    favorite?: boolean;
    onToggleFavorite?: (app: CatalogApp) => void;
    selectable?: boolean;
    selected?: boolean;
  },
) {
  const badge = app.in_store ? "store" : "restore";
  const BadgeIcon = badge === "store" ? Store : RotateCcw;
  const accent = app.color ?? "rgb(var(--brand-500))";
  const hasActivation = !!resolveAppActivation(app.activation);
  const version = formatCatalogCardVersion(app);
  // Битая ссылка на иконку показывала значок «нет картинки» прямо на карточке.
  const [brokenIcon, setBrokenIcon] = useState("");
  const iconUrl = app.icon_url?.trim() ?? "";
  const showIcon = !!iconUrl && brokenIcon !== iconUrl;
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDialogElement>(null);
  const [point, setPoint] = useState<{ x: number; y: number }>();
  useLayoutEffect(() => {
    const node = menu.current;
    if (!node || !point) return;
    const position = () => {
      node.style.left = `${Math.max(8, Math.min(point.x, innerWidth - node.offsetWidth - 8))}px`;
      node.style.top = `${Math.max(8, Math.min(point.y, innerHeight - node.offsetHeight - 8))}px`;
    };
    node.showModal();
    position();
    node.querySelector("button")?.focus({ preventScroll: true });
    window.addEventListener("resize", position);
    return () => { window.removeEventListener("resize", position); node.close(); };
  }, [point]);
  function dismiss() {
    menu.current?.close();
    setPoint(undefined);
    trigger.current?.focus({ preventScroll: true });
  }

  return (
    <div className={`panel app-card cv-card catalog-card group ${selected ? "ring-2 ring-brand-400" : ""}`}
      onContextMenu={event => {
        event.preventDefault();
        if (!point) setPoint({ x: event.clientX, y: event.clientY });
      }}
      onKeyDown={event => {
        if (point || !(event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) return;
        event.preventDefault();
        const bounds = event.currentTarget.getBoundingClientRect();
        setPoint({ x: bounds.left + 16, y: bounds.top + 16 });
      }}
      onPointerEnter={event => {
        lightCard(event);
        if (!selectable && event.pointerType !== "touch") onPreview?.(app);
      }}
      onPointerLeave={() => onPreview?.(null)}
      onFocus={event => { lightCard(event); if (!selectable) onPreview?.(app); }}
      onBlur={() => onPreview?.(null)} style={{ "--card-accent": accent } as React.CSSProperties}>
      <div className="card-light pointer-events-none absolute -right-12 -top-12 h-40 w-40 rounded-full opacity-20 blur-3xl transition-opacity duration-300 group-hover:opacity-35" style={{ background: accent }} />
      <div className="flex items-start justify-between gap-1">
        <div className="catalog-art relative h-[86px] w-[86px] shrink-0">
          <div className="card-light absolute inset-2 translate-y-3 rounded-[24px] opacity-30 blur-xl" style={{ background: accent }} />
          <div className="card-light absolute inset-1 translate-x-2 translate-y-2 rounded-[22px] bg-black/35" />
          {showIcon ? (
            <CachedImage
              key={iconUrl}
              src={iconUrl}
              alt=""
              draggable={false}
              loading="lazy"
              decoding="async"
              onError={() => setBrokenIcon(iconUrl)}
              className="relative h-[78px] w-[78px] rounded-[20px] object-cover drop-shadow-icon-lg ring-1 ring-white/20"
            />
          ) : (
            <div className="catalog-monogram relative grid h-[78px] w-[78px] place-items-center rounded-[20px] bg-brand-gradient text-3xl font-black drop-shadow-icon-lg">{app.title.slice(0, 1)}</div>
          )}
        </div>
        <div className="catalog-badges flex flex-col items-end gap-1.5">
          <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider ${badgeStyles[badge]}`}>
            <BadgeIcon size={11} />{badgeLabels[badge]}
          </span>
          {hasActivation && (
            <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-violet-400/20 bg-violet-400/10 px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-violet-300">
              <QrCode size={11} />Активация
            </span>
          )}
        </div>
      </div>

      <div className="mt-6 pb-10">
        <h3 className="line-clamp-2 break-words text-lg font-bold leading-snug tracking-tight text-white">{app.title}</h3>
        <p className="catalog-version mt-1 text-xs tabular-nums text-slate-500">{version}</p>
      </div>
      <button
        type="button"
        className="catalog-open absolute inset-0"
        ref={trigger}
        aria-keyshortcuts="Shift+F10"
        data-tour={dataTour}
        aria-label={`${app.title}, ${version}, ${badgeLabels[badge]}${hasActivation ? ", Активация" : ""}`}
        aria-pressed={selectable ? !!selected : undefined}
        onClick={event => onClick(app, event.currentTarget)}
      />
      {point && createPortal(
        <dialog ref={menu} aria-label={`Действия: ${app.title}`} onCancel={event => { event.preventDefault(); dismiss(); }}
          onMouseDown={event => { if (event.target === event.currentTarget) dismiss(); }}
          onFocus={event => event.stopPropagation()} onBlur={event => event.stopPropagation()} className="catalog-action-menu">
          <div role="menu" aria-label={app.title}
            onKeyDown={event => {
              if (event.key === "Tab") { event.preventDefault(); dismiss(); return; }
              if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
              event.preventDefault();
              const items = Array.from(event.currentTarget.querySelectorAll("button"));
              const index = items.indexOf(document.activeElement as HTMLButtonElement);
              items[event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length].focus();
            }}>
            <p aria-hidden>{app.title}</p>
            {(!selectable || onOpen) && <button type="button" role="menuitem" tabIndex={-1} onClick={() => { dismiss(); (onOpen ?? onClick)(app, trigger.current!); }}>
              {app.testflight?.url ? <ArrowUpRight size={16} aria-hidden /> : <PackageOpen size={16} aria-hidden />}
              {app.testflight?.url ? "Открыть TestFlight" : "Открыть карточку и версии"}
            </button>}
            {selectable && <button type="button" role="menuitem" tabIndex={-1} onClick={() => { dismiss(); onClick(app, trigger.current!); }}>
              {selected ? <X size={16} aria-hidden /> : <Check size={16} aria-hidden />}
              {selected ? "Снять выбор" : "Выбрать"}
            </button>}
            {onToggleFavorite && <button type="button" role="menuitem" tabIndex={-1} onClick={() => { dismiss(); onToggleFavorite(app); }}>
              <Star size={16} fill={favorite ? "currentColor" : "none"} aria-hidden />
              {favorite ? "Убрать из избранного" : "В избранное"}
            </button>}
          </div>
        </dialog>, document.body)}
      {onToggleFavorite && (
        <button
          type="button"
          aria-pressed={!!favorite}
          aria-label={favorite ? "Убрать из избранного" : "В избранное"}
          onClick={() => onToggleFavorite(app)}
          title={favorite ? "Убрать из избранного" : "В избранное"}
          className={`card-corner-btn absolute bottom-5 left-5 ${favorite ? "bg-amber-400/15 text-amber-300" : "bg-white/[0.055] text-slate-500 hover:bg-amber-400/15 hover:text-amber-300"}`}
        >
          <Star size={15} className={favorite ? "fill-amber-300" : ""} />
        </button>
      )}
      <div className="pointer-events-none absolute bottom-5 right-5" aria-hidden>
        {selectable ? (
          <span className={`card-corner-btn ${selected ? "bg-brand-500 text-white" : "bg-white/[0.055] text-slate-500"}`}>
            {selected ? <Check size={15} /> : <span className="h-3.5 w-3.5 rounded border border-current" />}
          </span>
        ) : (
          <span className="card-corner-btn catalog-launch bg-white/[0.055] text-brand-300 group-hover:bg-brand-500 group-hover:text-white group-focus-visible:bg-brand-500 group-focus-visible:text-white"><ArrowUpRight size={15} className="transition-transform duration-200 group-hover:-translate-y-px group-hover:translate-x-px" /></span>
        )}
      </div>
    </div>
  );
}

export default memo(AppCard);
