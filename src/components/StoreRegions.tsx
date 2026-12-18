import { Check, ChevronDown, Globe, LoaderCircle, Minus, Search, TriangleAlert } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { command } from "../lib/tauri";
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

  async function check(codes: string[] = []) {
    if (pending) return;
    setPending(codes);
    setRetry(null);
    try {
      const response = await command<Omit<Region, "name">[]>("app_regions", { appStoreId: id, codes: codes.length ? codes : null });
      const rows = response.map(row => ({ ...row, name: names.of(row.iso2.toUpperCase()) || row.code }));
      setRegions(previous => rows.map(row => {
        const old = previous.find(r => r.code === row.code);
        return row.available === null && old?.failed && !codes.includes(row.code) ? old : row;
      }));
    } catch {
      setRetry(codes);
    } finally {
      setPending(null);
    }
  }

  const needle = query.trim().toLowerCase();
  const matches = regions.filter(r => !needle || [r.name, r.code, r.iso2, english.of(r.iso2.toUpperCase()) || ""].some(s => s.toLowerCase().includes(needle)));
  const exact = matches.find(r => r.iso2 === needle || r.code.toLowerCase() === needle || r.name.toLowerCase() === needle);
  const single = exact ?? (matches.length === 1 ? matches[0] : null);
  useEffect(() => {
    if (!open || pending || retry || !single || single.failed || single.available !== null) return;
    const timer = window.setTimeout(() => void check([single.code]), 320);
    return () => window.clearTimeout(timer);
  }, [open, query, single, pending, retry]);
  const next = matches.filter(r => r.available === null && !r.failed).slice(0, 4);
  const available = regions.filter(r => r.available);
  const checked = regions.filter(r => r.available !== null).length;
  const failed = matches.filter(r => r.failed);
  const rank = (r: Region) => r.available ? 0 : r.available === false ? 1 : r.failed ? 2 : 3;
  matches.sort((a, b) => Number(b === exact) - Number(a === exact) || rank(a) - rank(b));

  return (
    <section className="mt-4 min-w-0 rounded-xl border border-[var(--stroke-divider)] bg-[var(--accent-subtle)] p-1.5 text-xs text-theme">
      <button type="button" aria-expanded={open} aria-controls={panel}
        className="flex w-full flex-wrap items-center gap-2 rounded-control px-2 py-2 text-left hover:bg-[var(--fill-subtle-hover)] active:bg-[var(--fill-subtle-pressed)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
        onClick={() => {
          setOpen(!open);
          if (!open && !pending) void check();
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
            <input type="search" aria-label="Поиск по регионам" value={query} onChange={event => setQuery(event.target.value)} placeholder="Страна или код региона"
              className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
          </label>
          {failed.length > 0 && <p role="status" className="mb-1 flex items-center gap-1">
            <TriangleAlert size={14} aria-hidden /> Нет ответа от App Store: {failed.length}
            <button type="button" disabled={!!pending} className={action} onClick={() => void check(failed.slice(0, 4).map(r => r.code))}>Повторить</button>
          </p>}
          <ul key={needle} className="max-h-48 overflow-y-auto overscroll-contain" tabIndex={0} aria-label="Регионы App Store" aria-busy={!!pending}>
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
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <span className="tabular-nums text-muted">Проверено: {checked} из {regions.length}</span>
            {!!next.length && <button type="button" className={action} disabled={!!pending}
              onClick={() => void check(next.map(r => r.code))}>Проверить ещё: {next.length}</button>}
          </div>
        </>}
        {retry && <p role="alert">Не удалось загрузить витрины. <button type="button" className={action} onClick={() => void check(retry)}>Повторить</button></p>}
      </div>
    </section>
  );
}
