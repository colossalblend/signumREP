import { ArrowRight, ArrowUpCircle, Check, ChevronDown, LoaderCircle, ShieldCheck, Smartphone, UserRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { catalogCommand } from "../lib/catalogRequest";
import { command, errorMessage } from "../lib/tauri";
import type { AppUpdateFoundEvent } from "../types";

type Props = {
  updates: AppUpdateFoundEvent[];
  busy?: boolean;
  onQueued: (appIds: string[]) => void;
};
type Item = Pick<AppUpdateFoundEvent, "app_id" | "bundle_id" | "installed_version" | "app_store_id">;
type Build = { version: string; external_id: string; min_ios: string };
type Skip = { appId: string; reason: string };
type Preview = {
  destination: { udid: string; ios: string; method: string; account: string; region: string };
  device_name: string;
  offers: { item: Item; builds: Build[] }[];
  skipped: Skip[];
};

const limit = 25;

export default function BulkUpdates({ updates, busy, onQueued }: Props) {
  const [picked, setPicked] = useState<string[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [choices, setChoices] = useState(new Map<string, string>());
  const [review, setReview] = useState(false);
  const [pending, setPending] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [skipped, setSkipped] = useState<Skip[]>([]);
  const running = useRef(false);
  const checking = useRef<AbortController | null>(null);
  const location = useLocation();
  const handled = useRef<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const step = review ? 2 : preview ? 1 : 0;
  const previousStep = useRef(step);
  useEffect(() => {
    if (previousStep.current !== step) heading.current?.focus();
    previousStep.current = step;
  }, [step]);
  useEffect(() => {
    const id = location.state?.updateAppId;
    if (typeof id !== "string" || handled.current === location.key || preview || pending || busy) return;
    if (!updates.some(item => item.app_id === id)) return;
    if (collapsed) { setCollapsed(false); return; }
    handled.current = location.key;
    setPicked(current => current.includes(id) || current.length >= limit ? current : [...current, id]);
    document.getElementById(`update-${id}`)?.focus();
  }, [location, updates, preview, pending, busy, collapsed]);
  useEffect(() => () => checking.current?.abort(), []);
  const disabled = pending || busy;
  const names = new Map(updates.map(item => [item.app_id, item.title]));
  const selected = updates.filter(item => picked.includes(item.app_id));
  const selections = preview?.offers.flatMap(({ item, builds }) => {
    const build = builds.find(b => b.external_id === choices.get(item.app_id));
    return build ? [{ item, build }] : [];
  }) ?? [];

  async function check() {
    if (running.current || busy || !selected.length || selected.length > limit) return;
    running.current = true;
    setPending(true);
    setMessage("");
    setError("");
    setSkipped([]);
    const request = new AbortController();
    checking.current = request;
    try {
      const result = await catalogCommand<Preview>("preview_bulk_updates", {
        items: selected.map(({ app_id, bundle_id, installed_version, app_store_id }) =>
          ({ app_id, bundle_id, installed_version, app_store_id })),
      }, request.signal);
      setSkipped(result.skipped);
      if (!result.offers.length) {
        setMessage("Нет подтверждённых обновлений. Проверьте причины ниже или выберите другие приложения.");
        return;
      }
      setChoices(new Map(result.offers.map(({ item, builds }) => [item.app_id, builds[0].external_id])));
      setPreview(result);
    } catch (e) {
      if (!request.signal.aborted) setError(errorMessage(e));
    } finally {
      checking.current = null;
      running.current = false;
      setPending(false);
    }
  }

  async function submit() {
    if (running.current || busy || !review || !preview || !selections.length) return;
    running.current = true;
    setPending(true);
    setError("");
    try {
      const result = await command<{ jobIds: string[]; skipped: Skip[] }>("enqueue_bulk_updates", {
        expected: preview.destination, selections,
      });
      const queued = selections.map(({ item }) => item.app_id)
        .filter(id => !result.skipped.some(skip => skip.appId === id));
      setMessage(`Добавлено в очередь: ${result.jobIds.length}. Пропущено: ${result.skipped.length + preview.skipped.length}.`);
      setSkipped([...preview.skipped, ...result.skipped]);
      setPicked(picked.filter(id => !queued.includes(id)));
      if (queued.length) onQueued(queued);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setReview(false);
      setPreview(null);
      setPending(false);
      running.current = false;
    }
  }

  if (!updates.length && !message && !error && !pending && !preview) return null;
  const canCollapse = !preview && !pending && updates.length > 0;
  return (
    <section className="sg-surface sg-enter queue-updates" aria-label="Обновления приложений" aria-busy={pending}>
      <header className="updates-head">
        <span className="sg-emblem"><ArrowUpCircle size={21} aria-hidden /></span>
        <h2 ref={heading} tabIndex={-1}>{review ? "Подтвердите обновления" : preview ? "Выберите версии" : updates.length ? `Доступны обновления · ${updates.length}` : "Результат проверки"}</h2>
        {(preview || updates.length > 0) && <ol className="updates-steps" aria-label="Этапы обновления">
          {["Приложения", "Версии", "Подтверждение"].map((title, index) => <li key={title} aria-current={index === step ? "step" : undefined}>
            <span>{step > index ? <Check size={12} aria-hidden /> : index + 1}</span>{title}
          </li>)}
        </ol>}
        {canCollapse && <button type="button" className="btn-secondary p-2" aria-expanded={!collapsed} aria-controls="update-choices"
          aria-label={collapsed ? "Показать обновления" : "Свернуть обновления"} onClick={() => setCollapsed(!collapsed)}><ChevronDown size={16} /></button>}
      </header>
      <div id="update-choices" hidden={canCollapse && collapsed}>
      {!preview && updates.length > 0 && <>
        <div className="updates-select">
          <button type="button" className="btn-secondary" disabled={disabled}
            onClick={() => setPicked(selected.length ? [] : updates.slice(0, limit).map(item => item.app_id))}>
            {selected.length ? "Снять выбор" : updates.length > limit ? `Выбрать первые ${limit}` : "Выбрать все"}
          </button>
          <span>Выбрано: {selected.length} из {updates.length} · до {limit} за раз</span>
        </div>
        <div className="updates-list">
          {updates.map(item => {
            const checked = picked.includes(item.app_id);
            return <label key={item.app_id} className="updates-row" data-picked={checked}>
              <input type="checkbox" id={`update-${item.app_id}`} checked={checked} disabled={disabled || (!checked && selected.length >= limit)}
                className="h-4 w-4 accent-brand-500 focus-visible:outline focus-visible:outline-brand-400"
                onChange={() => setPicked(checked ? picked.filter(id => id !== item.app_id) : [...picked, item.app_id])} />
              <span className="min-w-0 flex-1 break-words font-semibold">{item.title}</span>
              <span className="updates-change">{item.installed_version}<ArrowRight size={14} aria-label="до" /><b>{item.remote_version}</b> в каталоге</span>
            </label>;
          })}
        </div>
        <div className="updates-footer">
          <p><ShieldCheck size={16} aria-hidden />Проверим до 8 последних сборок каждого приложения в покупках Apple ID. Новых покупок не будет.</p>
          <button type="button" className="btn-primary" disabled={disabled || !selected.length} onClick={() => void check()}>
            {pending ? <><LoaderCircle size={16} className="motion-safe:animate-spin" />Проверяем версии…</> : <>Проверить выбранные<ArrowRight size={16} /></>}
          </button>
          {pending && <button type="button" className="btn-secondary" onClick={() => checking.current?.abort()}>Остановить проверку</button>}
        </div>
      </>}
      {preview && <div key={step} className="sg-enter">
        <div className="updates-destination">
          <p><Smartphone size={16} aria-hidden /><span><strong>{preview.device_name}</strong> · …{preview.destination.udid.slice(-6)} · iOS {preview.destination.ios} · {preview.destination.method === "wifi" ? "Wi-Fi" : "USB"}</span></p>
          <p><UserRound size={16} aria-hidden /><span>Apple ID: {preview.destination.account}{preview.destination.region && ` · ${preview.destination.region}`}</span></p>
        </div>
        <div className="updates-list">
          {preview.offers.map(({ item, builds }) => {
            const id = item.app_id;
            const chosen = builds.find(b => b.external_id === choices.get(id));
            if (review && !chosen) return null;
            return <div key={id} className="updates-row">
              <div className="min-w-0 break-words"><strong>{names.get(id) || item.bundle_id}</strong><br /><small>Установлено: {item.installed_version}</small></div>
              {review && chosen ? <span className="updates-change"><ArrowRight size={14} /><b>{chosen.version}</b> · сборка {chosen.external_id} · iOS {chosen.min_ios}+</span> :
                <label className="max-w-full text-xs">Новая версия для {names.get(id) || item.bundle_id}
                  <select className="field mt-1 block max-w-full" disabled={disabled} value={choices.get(id) ?? ""}
                    onChange={event => setChoices(new Map(choices).set(id, event.target.value))}>
                    <option value="">Пропустить</option>
                    {builds.map(b => <option key={b.external_id} value={b.external_id}>
                      {b.version} · сборка {b.external_id} · iOS {b.min_ios}+
                    </option>)}
                  </select>
                </label>}
            </div>;
          })}
        </div>
        <div className="updates-footer">
          {review && <p><ShieldCheck size={16} aria-hidden />Повторно проверим выбранные сборки в покупках Apple ID.</p>}
          <button type="button" className="btn-secondary" disabled={disabled}
            onClick={() => review ? setReview(false) : setPreview(null)}>{review ? "Изменить версии" : "К списку"}</button>
          {review ? <button key="submit" type="button" className="btn-primary" disabled={disabled || !selections.length} onClick={() => void submit()}>
            {pending ? "Проверяем и добавляем…" : `Добавить в очередь (${selections.length})`}
          </button> : <button key="review" type="button" className="btn-primary" disabled={disabled || !selections.length} onClick={() => setReview(true)}>
            К подтверждению ({selections.length})
          </button>}
        </div>
      </div>}
      </div>
      {message && <p className="sg-enter mt-3 text-sm" role="status">{message}</p>}
      {error && <p role="alert" className="sg-note sg-enter mt-3">{error}</p>}
      {skipped.length > 0 && <ul className="updates-skipped">
        {skipped.map(skip => <li key={skip.appId}><strong>{names.get(skip.appId) || skip.appId}</strong> — {skip.reason}</li>)}
      </ul>}
    </section>
  );
}
