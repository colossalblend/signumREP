import { Check, ChevronDown, Pipette } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  BRAND_ACCENT, WINDOWS_ACCENTS, contrast, deriveAccent, hexToRgb, hsvToRgb, normalizeHex, rgbToHex, rgbToHsv,
  type Rgb,
} from "../lib/accent";
import { currentBackdrop, onBackdropChange, type Backdrop, type Design } from "../lib/appearance";

/* ------------------------------------------------------------- дизайн --- */

const DESIGNS: Array<{ id: Design; title: string; hint: string }> = [
  { id: "default", title: "Основной", hint: "Фирменный стиль Signum" },
  { id: "win11", title: "Windows 11", hint: "Fluent 2: Mica, Segoe UI Variable, элементы Windows" },
];

function isWindowsHost() {
  const ua = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData;
  return /windows/i.test(ua?.platform ?? "") || /Windows/i.test(navigator.userAgent);
}

/** Миниатюра окна в выбранном дизайне — как превью тем в Параметрах Windows. */
function DesignPreview({ design }: { design: Design }) {
  return (
    <span className={`design-preview is-${design}`} aria-hidden>
      <span className="design-preview-nav">
        <i className="is-brand" />
        <i className="is-active" />
        <i />
        <i />
      </span>
      <span className="design-preview-body">
        <i className="is-title" />
        <i className="is-card" />
        <i className="is-card is-short" />
        <i className="is-button" />
      </span>
    </span>
  );
}

export function DesignChoice({ value, onChange }: { value: Design; onChange: (design: Design) => void }) {
  const [backdrop, setBackdrop] = useState<Backdrop>(() => currentBackdrop());
  useEffect(() => onBackdropChange(setBackdrop), []);
  const windows = useMemo(isWindowsHost, []);
  const labelId = useId();

  return (
    <div>
      <div id={labelId} className="text-xs font-semibold text-slate-400">Дизайн</div>
      <div role="radiogroup" aria-labelledby={labelId} className="mt-2 grid grid-cols-2 gap-3">
        {DESIGNS.map(option => {
          const selected = value === option.id;
          return (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(option.id)}
              className={`design-option rounded-xl border p-3 text-left transition ${selected ? "is-selected border-brand-400/50 bg-brand-500/10" : "border-subtle bg-black/5 hover:bg-white/[0.04] dark:bg-black/10"}`}
            >
              <DesignPreview design={option.id} />
              <span className="mt-3 flex items-center gap-2">
                <span className={`design-option-radio ${selected ? "is-on" : ""}`} aria-hidden />
                <span className="text-sm font-semibold text-theme">{option.title}</span>
              </span>
              <span className="mt-1 block pl-6 text-xs leading-4 text-muted">{option.hint}</span>
            </button>
          );
        })}
      </div>
      {value === "win11" && (
        <p className="mt-2 text-[11px] leading-4 text-slate-500">
          {backdrop === "mica"
            ? "Фон окна — Mica: материал Windows 11 с оттенком обоев."
            : windows
              ? "Mica работает в Windows 11 при включённых «Эффектах прозрачности» и без «Упрощённого оформления» с отключённым размытием. Сейчас — сплошной фон Windows 11."
              : "Mica есть только в Windows 11 — здесь используется сплошной фон Fluent."}
        </p>
      )}
    </div>
  );
}

/* ------------------------------------------------------------- акцент --- */

function Swatch({ hex, name, selected, onSelect }: { hex: string; name: string; selected: boolean; onSelect: () => void }) {
  const rgb = hexToRgb(hex);
  const mark = contrast(rgb, [0, 0, 0]) > contrast(rgb, [255, 255, 255]) ? "#000" : "#fff";
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-label={name}
      title={`${name} · ${hex.toUpperCase()}`}
      onClick={onSelect}
      className={`accent-swatch ${selected ? "is-selected" : ""}`}
      style={{ background: hex }}
    >
      {selected && <Check size={14} strokeWidth={2.5} color={mark} aria-hidden />}
    </button>
  );
}

function ratioLabel(value: number) {
  const level = value >= 7 ? "AAA" : value >= 4.5 ? "AA" : "ниже AA";
  return `${value.toFixed(1)}:1 · ${level}`;
}

export function AccentChoice({ value, onChange }: { value: string; onChange: (accent: string) => void }) {
  const hex = normalizeHex(value);
  const isWindowsPreset = !!hex && WINDOWS_ACCENTS.some(p => p.hex.toLowerCase() === hex);
  const [customOpen, setCustomOpen] = useState(() => !!hex && !isWindowsPreset);
  const labelId = useId();
  const info = useMemo(() => deriveAccent(hex ?? BRAND_ACCENT), [hex]);

  return (
    <div>
      <div id={labelId} className="text-xs font-semibold text-slate-400">Акцентный цвет</div>
      <p className="mt-1 text-[11px] leading-4 text-slate-500">
        Основные кнопки, переключатели, ссылки, выделение и полосы загрузки. Оттенки для наведения, нажатия и текста подбираются автоматически с контрастом не ниже WCAG AA.
      </p>
      <div role="radiogroup" aria-labelledby={labelId} className="accent-grid mt-3">
        <Swatch hex={BRAND_ACCENT} name="Signum (фирменный)" selected={!hex} onSelect={() => onChange("")} />
        {WINDOWS_ACCENTS.map(preset => (
          <Swatch
            key={preset.hex}
            hex={preset.hex}
            name={preset.name}
            selected={hex === preset.hex.toLowerCase()}
            onSelect={() => onChange(preset.hex.toLowerCase())}
          />
        ))}
      </div>

      <div className="mt-4 rounded-xl border border-subtle bg-black/5 dark:bg-black/10">
        <button
          type="button"
          aria-expanded={customOpen}
          onClick={() => setCustomOpen(open => !open)}
          className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-left"
        >
          <span className="accent-current" style={{ background: hex ?? BRAND_ACCENT }} aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-theme">Свой цвет</span>
            <span className="block text-xs text-muted">
              {hex && !isWindowsPreset ? hex.toUpperCase() : "Пипетка, RGB и HEX"}
            </span>
          </span>
          <ChevronDown size={16} className={`shrink-0 text-muted transition ${customOpen ? "rotate-180" : ""}`} />
        </button>
        {customOpen && (
          <div className="border-t border-subtle p-4">
            <ColorPicker value={hex ?? BRAND_ACCENT} onChange={next => onChange(next === BRAND_ACCENT ? "" : next)} />
          </div>
        )}
      </div>

      <div className="mt-3 grid gap-x-4 gap-y-1 text-[11px] leading-4 text-slate-500 sm:grid-cols-3">
        <span>Текст на кнопке: {ratioLabel(info.buttonContrast)}</span>
        <span>Ссылки на тёмном: {ratioLabel(info.textContrastDark)}</span>
        <span>Ссылки на светлом: {ratioLabel(info.textContrastLight)}</span>
      </div>
    </div>
  );
}

/* --------------------------------------------------------- палитра --- */

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

function ColorPicker({ value, onChange }: { value: string; onChange: (hex: string) => void }) {
  const rgb = hexToRgb(value);
  // Тон и насыщенность храним отдельно: у серых и чёрных цветов они не
  // восстанавливаются из RGB, и ползунки прыгали бы в ноль.
  const [hsv, setHsv] = useState<[number, number, number]>(() => rgbToHsv(rgb));
  const [hexDraft, setHexDraft] = useState(value.toUpperCase());
  const [hexError, setHexError] = useState(false);
  const areaRef = useRef<HTMLDivElement>(null);
  const lastEmitted = useRef(value);

  // Цвет сменили снаружи (образец из палитры) — синхронизируем поля.
  useEffect(() => {
    if (value === lastEmitted.current) return;
    lastEmitted.current = value;
    setHsv(rgbToHsv(hexToRgb(value)));
    setHexDraft(value.toUpperCase());
    setHexError(false);
  }, [value]);

  function emit(next: Rgb, nextHsv?: [number, number, number]) {
    const hex = rgbToHex(next);
    lastEmitted.current = hex;
    setHsv(nextHsv ?? rgbToHsv(next));
    setHexDraft(hex.toUpperCase());
    setHexError(false);
    onChange(hex);
  }

  function setFromHsv(h: number, s: number, v: number) {
    emit(hsvToRgb(h, s, v), [h, s, v]);
  }

  function pickAt(clientX: number, clientY: number) {
    const area = areaRef.current;
    if (!area) return;
    const box = area.getBoundingClientRect();
    const s = clamp((clientX - box.left) / box.width, 0, 1);
    const v = 1 - clamp((clientY - box.top) / box.height, 0, 1);
    setFromHsv(hsv[0], s, v);
  }

  function onAreaKey(e: React.KeyboardEvent) {
    const step = e.shiftKey ? 0.1 : 0.02;
    const [h, s, v] = hsv;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step],
    };
    const move = moves[e.key];
    if (!move) return;
    e.preventDefault();
    setFromHsv(h, clamp(s + move[0], 0, 1), clamp(v + move[1], 0, 1));
  }

  function commitHex(raw: string) {
    const normalized = normalizeHex(raw);
    if (!normalized) {
      setHexError(true);
      return;
    }
    emit(hexToRgb(normalized));
  }

  const [h, s, v] = hsv;
  const hueColor = rgbToHex(hsvToRgb(h, 1, 1));
  const channels: Array<{ key: 0 | 1 | 2; label: string }> = [
    { key: 0, label: "R" }, { key: 1, label: "G" }, { key: 2, label: "B" },
  ];

  return (
    <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div>
        <div
          ref={areaRef}
          role="slider"
          tabIndex={0}
          aria-label="Насыщенность и яркость"
          aria-valuetext={`Насыщенность ${Math.round(s * 100)} %, яркость ${Math.round(v * 100)} %`}
          className="color-area"
          style={{ backgroundColor: hueColor }}
          onPointerDown={e => {
            e.currentTarget.setPointerCapture(e.pointerId);
            pickAt(e.clientX, e.clientY);
          }}
          onPointerMove={e => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) pickAt(e.clientX, e.clientY);
          }}
          onKeyDown={onAreaKey}
        >
          <span className="color-area-thumb" style={{ left: `${s * 100}%`, top: `${(1 - v) * 100}%`, background: value }} />
        </div>
        <label className="mt-3 block">
          <span className="sr-only">Тон</span>
          <input
            type="range"
            min={0}
            max={359}
            value={Math.round(h)}
            aria-label="Тон"
            className="color-slider is-hue"
            onChange={e => setFromHsv(Number(e.target.value), s, v)}
          />
        </label>
      </div>

      <div className="space-y-2.5">
        {channels.map(({ key, label }) => {
          const from: [number, number, number] = [rgb[0], rgb[1], rgb[2]];
          const to: [number, number, number] = [rgb[0], rgb[1], rgb[2]];
          from[key] = 0;
          to[key] = 255;
          return (
            <div key={label} className="flex items-center gap-3">
              <span className="w-3 text-xs font-semibold text-muted">{label}</span>
              <input
                type="range"
                min={0}
                max={255}
                value={rgb[key]}
                aria-label={`${label}: ${rgb[key]}`}
                className="color-slider min-w-0 flex-1"
                style={{ backgroundImage: `linear-gradient(90deg, ${rgbToHex(from)}, ${rgbToHex(to)})` }}
                onChange={e => {
                  const next: [number, number, number] = [rgb[0], rgb[1], rgb[2]];
                  next[key] = Number(e.target.value);
                  emit(next);
                }}
              />
              <input
                type="number"
                min={0}
                max={255}
                value={rgb[key]}
                aria-label={`${label}, 0–255`}
                className="field w-[68px] shrink-0 px-2 py-1.5 text-center tabular-nums"
                onChange={e => {
                  const n = Number(e.target.value);
                  if (!Number.isFinite(n)) return;
                  const next: [number, number, number] = [rgb[0], rgb[1], rgb[2]];
                  next[key] = clamp(Math.round(n), 0, 255);
                  emit(next);
                }}
              />
            </div>
          );
        })}
        <div className="flex items-start gap-3 pt-1">
          <span className="mt-2 w-3 text-xs font-semibold text-muted">#</span>
          <label className="min-w-0 flex-1">
            <span className="sr-only">HEX</span>
            <input
              className={`field py-1.5 font-mono uppercase ${hexError ? "is-invalid" : ""}`}
              value={hexDraft}
              maxLength={7}
              spellCheck={false}
              aria-invalid={hexError}
              aria-describedby={hexError ? "accent-hex-error" : undefined}
              onChange={e => {
                const next = e.target.value;
                setHexDraft(next);
                const normalized = normalizeHex(next);
                setHexError(false);
                if (normalized && /^#?[0-9a-f]{6}$/i.test(next.trim())) emit(hexToRgb(normalized));
              }}
              onBlur={e => commitHex(e.target.value)}
              onKeyDown={e => {
                if (e.key === "Enter") commitHex((e.target as HTMLInputElement).value);
              }}
            />
            {hexError && (
              <span id="accent-hex-error" className="mt-1 block text-[11px] text-rose-300">
                Нужен цвет вида #RRGGBB или #RGB
              </span>
            )}
          </label>
          <label className="btn-secondary relative shrink-0 cursor-pointer px-3" title="Системная палитра">
            <Pipette size={15} />
            <span className="sr-only">Системная палитра</span>
            <input
              type="color"
              value={value}
              className="absolute inset-0 cursor-pointer opacity-0"
              onChange={e => emit(hexToRgb(e.target.value))}
            />
          </label>
        </div>
      </div>
    </div>
  );
}
