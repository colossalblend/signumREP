import { Check, ChevronDown, Globe, LoaderCircle, Minus, Search, Square, TriangleAlert } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { catalogCommand } from "../lib/catalogRequest";
import flags from "../lib/marketFlags.json";

type Region = {
  code: string;
  iso2: string;
  name: string;
  available: boolean | null;
  failed: boolean;
};

const action = "rounded-control px-2 py-1 text-xs font-medium text-accent-text hover:bg-[var(--accent-subtle)] active:opacity-70 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-current";
const names = new Intl.DisplayNames("ru", { type: "region" });
const english = new Intl.DisplayNames("en", { type: "region" });

function Flag({ iso2 }: { iso2: string }) {
  const index = flags.indexOf(iso2);
  return index < 0 ? null : <span aria-hidden className="inline-block h-[18px] w-6 shrink-0 rounded-[4px] ring-1 ring-black/10"
    style={{ backgroundImage: "url(/flags/markets.png)", backgroundSize: "288px 270px", backgroundPosition: `${-(index % 12) * 24}px ${-Math.floor(index / 12) * 18}px` }} />;
}

export default function StoreRegions({ appStoreId }: { appStoreId: string }) {
  const id = String(appStoreId ?? "").trim();
  return /^\d+$/.test(id) && /[1-9]/.test(id) ? <RegionList key={id} id={id} /> : null;
}

function RegionList({ id }: { id: string }) {
  const panel = useId();
  const [open, setOpen] = useState(false);
  const [regions, setRegions] = useState<Region[]>([]);
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState<string[] | null>(null);
  const [retry, setRetry] = useState<string[] | null>(null);
  const [checkingAll, setCheckingAll] = useState(false);
  const [stopped, setStopped] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  function stopCheck() {
    request.current?.abort();
    request.current = null;
    setPending(null);
    setCheckingAll(false);
    setStopped(true);
    setRetry(null);
  }

  async function check(codes: string[] = [], all = false) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setCheckingAll(all);
    setStopped(false);
    setRetry(null);
    let batch = codes.slice(0, 4);
    try {
      // One bounded pass: no simultaneous batches, no endless retries of a failed storefront.
      let remaining = codes.slice(4);
      for (;;) {
        const current = batch;
        setPending(current);
        const response = await catalogCommand<Omit<Region, "name">[]>("app_regions", {
          appStoreId: id, codes: current.length ? current : null,
        }, controller.signal);
        if (controller.signal.aborted) return;
        const checkedCodes = new Set(response.filter(r => r.available !== null).map(r => r.code));
        setRegions(previous => {
          const known = new Map(previous.map(row => [row.code, row]));
          return response.map(row => {
            const old = known.get(row.code);
            if (old && row.available === null && !current.includes(row.code)) return old;
            return { ...row, name: old?.name ?? (names.of(row.iso2.toUpperCase()) || row.code) };
          });
        });
        if (!all) break;
        remaining = remaining.filter(code => !checkedCodes.has(code));
        if (!remaining.length) break;
        batch = remaining.splice(0, 4);
      }
    } catch {
      if (!controller.signal.aborted) setRetry(batch);
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setCheckingAll(false);
        setPending(null);
      }
    }
  }

  const needle = query.trim().toLowerCase();
  const matches = regions.filter(r => !needle || [r.name, r.code, r.iso2, english.of(r.iso2.toUpperCase()) || ""].some(s => s.toLowerCase().includes(needle)));
  const exact = matches.find(r => r.iso2 === needle || r.code.toLowerCase() === needle || r.name.toLowerCase() === needle);
  const single = exact ?? (matches.length === 1 ? matches[0] : null);
  useEffect(() => {
    if (!open || pending || stopped || retry || !single || single.failed || single.available !== null) return;
    const timer = window.setTimeout(() => void check([single.code]), 320);
    return () => window.clearTimeout(timer);
  }, [open, query, single, pending, stopped, retry]);
  const next = matches.filter(r => r.available === null && !r.failed).slice(0, 4);
  const remaining = regions.filter(r => r.available === null);
  const available = regions.filter(r => r.available);
  const checked = regions.filter(r => r.available !== null).length;
  const failed = matches.filter(r => r.failed);
  const rank = (r: Region) => r.available ? 0 : r.available === false ? 1 : r.failed ? 2 : 3;
  matches.sort((a, b) => Number(b === exact) - Number(a === exact) || rank(a) - rank(b));

  return (
    <section className="mt-4 min-w-0 rounded-xl border border-subtle bg-[var(--accent-subtle)] p-1.5 text-xs text-theme">
      <button type="button" aria-expanded={open} aria-controls={panel}
        className="flex w-full flex-wrap items-center gap-2 rounded-control px-2 py-2 text-left hover:bg-[var(--fill-subtle-hover)] active:bg-[var(--fill-subtle-pressed)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
        onClick={() => {
          setOpen(!open);
          if (open) stopCheck();
          else void check();
        }}>
        <Globe size={16} className="text-accent-text" aria-hidden />
        <span className="mr-auto text-sm font-semibold">Регионы App Store</span>
        {!open && <span className="flex gap-1">{available.slice(0, 3).map(r => <Flag key={r.code} iso2={r.iso2} />)}</span>}
        <span className="flex items-center gap-1 tabular-nums text-accent-text" role="status">
          {pending ? <><LoaderCircle size={14} className="motion-safe:animate-spin" /> Проверяем…</>
            : checked ? `Доступно: ${available.length} из ${checked}`
            : retry || failed.length ? "Не удалось проверить" : "Проверить"}
        </span>
        <ChevronDown size={16} aria-hidden className={`motion-safe:transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      <div id={panel} hidden={!open} className="panel-reveal px-2 pb-2">
        {regions.length > 0 && <>
          <label className="my-2 flex items-center gap-2 rounded-control border border-[var(--stroke-control)] bg-[var(--fill-control)] px-2 py-1.5 focus-within:ring-2 focus-within:ring-accent">
            <Search size={14} aria-hidden />
            <input type="search" aria-label="Поиск по регионам" value={query} onChange={event => {
              if (!checkingAll) stopCheck();
              setStopped(false);
              setQuery(event.target.value);
            }} placeholder="Страна или код региона"
              className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
          </label>
          {failed.length > 0 && <p role="status" className="mb-1 flex items-center gap-1">
            <TriangleAlert size={14} aria-hidden /> Нет ответа от App Store: {failed.length}
            <button type="button" disabled={!!pending} className={action} onClick={() => void check(failed.slice(0, 4).map(r => r.code))}>Повторить</button>
          </p>}
          <ul key={needle} className="max-h-[min(12rem,24vh)] overflow-y-auto overscroll-contain" tabIndex={0} aria-label="Регионы App Store" aria-busy={!!pending}>
            {matches.map(r => (
              <li key={r.code} className="flex min-h-8 items-center gap-2 border-b border-[var(--stroke-divider)] last:border-0">
                <Flag iso2={r.iso2} />
                <span className="min-w-0 flex-1">{r.name} <span className="text-[var(--text-secondary)]">{r.iso2.toUpperCase()}</span></span>
                {r.available === true ? <span className="flex items-center gap-1 text-accent-text"><Check size={14} />Доступно</span>
                  : r.available === false ? <span className="flex items-center gap-1"><Minus size={14} />Недоступно</span>
                  : <button type="button" className={action} disabled={!!pending} aria-label={`Проверить: ${r.name}`}
                      onClick={() => void check([r.code])}>{pending?.includes(r.code) ? "Проверяем…" : r.failed ? "Повторить" : "Проверить"}</button>}
              </li>
            ))}
          </ul>
          {!matches.length && <p className="py-2">Регион не найден</p>}
          <div role="progressbar" aria-label="Проверка регионов" aria-valuenow={checked} aria-valuemax={regions.length}
            className="mt-3 h-1 overflow-hidden rounded-full bg-slate-500/20">
            <div className="h-full rounded-full bg-accent-fill motion-safe:transition-[width] motion-safe:duration-300" style={{ width: `${checked * 100 / regions.length}%` }} />
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <span className="tabular-nums text-muted">Проверено: {checked} из {regions.length}</span>
            {checkingAll ? <button type="button" className="btn-secondary px-3 py-1.5 text-xs" onClick={stopCheck}>
              <Square size={12} /> Остановить
            </button> : !!remaining.length && <div className="flex items-center gap-1">
              {!!next.length && next.length < remaining.length && <button type="button" className={action} disabled={!!pending}
                onClick={() => void check(next.map(r => r.code))}>Ещё {next.length}</button>}
              <button type="button" className="btn-secondary px-3 py-1.5 text-xs" disabled={!!pending}
                onClick={() => void check(remaining.map(r => r.code), true)}>Проверить все</button>
            </div>}
          </div>
        </>}
        {retry && <p role="alert">Не удалось загрузить витрины. <button type="button" className={action} onClick={() => void check(retry)}>Повторить</button></p>}
      </div>
    </section>
  );
}
