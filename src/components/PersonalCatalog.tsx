import { invoke } from "@tauri-apps/api/core";
import { BookMarked, ChevronDown, ChevronRight, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import CachedImage from "./CachedImage";
import "./personalCatalog.css";

const KEY = "signum.personalCatalog.v1";
const MAX_BYTES = 65536;
const HOUR = 3600000;
const modes = { file: "Из файла", text: "Вставить ID", url: "По ссылке" };
type Mode = keyof typeof modes;
type List = { ids: string[]; duplicates: number };
type Saved = List & { url: string; updated: number; entry: boolean; hours: number };
type Label = { id: string; title: string; icon?: string | null };
type Props = {
  apps: { title: string; app_store_ids?: string[] | null; icon_url?: string | null }[];
  onSelect: (id: string) => void;
};

function readCache(): Saved | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw || raw.length > 32768) return null;
    const v: Saved = JSON.parse(raw);
    if (!Array.isArray(v.ids) || !v.ids.length || v.ids.length > 500 || new Set(v.ids).size !== v.ids.length
      || !v.ids.every(id => typeof id === "string" && /^[1-9]\d{7,11}$/.test(id))
      || typeof v.url !== "string" || v.url.length > 2048 || typeof v.entry !== "boolean"
      || !Number.isInteger(v.hours) || v.hours < 0 || v.hours > 168
      || !Number.isInteger(v.duplicates) || v.duplicates < 0 || v.duplicates + v.ids.length > 500
      || !Number.isSafeInteger(v.updated) || v.updated <= 0 || v.updated > 8640000000000000) return null;
    return v;
  } catch {
    return null;
  }
}

function active() {
  return document.visibilityState === "visible" && document.hasFocus() && navigator.onLine;
}

function check(text: string | null, url: string | null) {
  return invoke<List>("personal_ids", { text, url });
}

function message(error: unknown) {
  return typeof error === "string" && /^[А-ЯЁ]/.test(error) && !error.includes("://")
    ? error : "Не удалось проверить источник. Проверьте данные и повторите попытку.";
}

let lastAttempt = 0;

export default function PersonalCatalog({ apps, onSelect }: Props) {
  const [saved, setSaved] = useState(readCache);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(!saved);
  const [mode, setMode] = useState<Mode>("file");
  const [file, setFile] = useState<File | null>(null);
  const [input, setInput] = useState("");
  const [preview, setPreview] = useState<List | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");
  const [removing, setRemoving] = useState(false);
  const [labels, setLabels] = useState<Map<string, Label | null>>(new Map());
  const entered = useRef(false);
  const attempted = useRef(0);
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  function persist(value: Saved | null) {
    try {
      if (value) localStorage.setItem(KEY, JSON.stringify(value));
      else localStorage.removeItem(KEY);
    } catch {
      setError("Не удалось записать изменения. Проверьте доступ к локальному хранилищу.");
      return false;
    }
    setSaved(value);
    setError("");
    return true;
  }

  function reset(next: Mode = "file") {
    setMode(next);
    setInput("");
    setFile(null);
    setFilter("");
    setPreview(null);
    setError("");
    setRemoving(false);
  }

  async function validate() {
    setBusy("Проверяем список…");
    setError("");
    setPreview(null);
    try {
      if (mode === "file") {
        if (!file || !/\.(json|gson|txt)$/i.test(file.name)) return setError("Выберите файл JSON, GSON или TXT.");
        if (file.size > MAX_BYTES) return setError("Файл больше 64 КБ. Сократите список.");
        let text: string;
        try {
          text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
        } catch {
          return setError("Не удалось прочитать файл. Сохраните его в UTF-8 и выберите заново.");
        }
        setPreview(await check(text, null));
      } else {
        if (input.length > (mode === "url" ? 2048 : MAX_BYTES)) {
          return setError(mode === "url" ? "Ссылка длиннее 2048 символов." : "Список больше 64 КБ.");
        }
        setPreview(await (mode === "url" ? check(null, input.trim()) : check(input, null)));
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy("");
    }
  }

  async function refresh(current: Saved) {
    lastAttempt = attempted.current = Date.now();
    entered.current = true;
    setBusy("Обновляем список…");
    setError("");
    try {
      const list = await check(null, current.url);
      if (alive.current && persist({ ...current, ...list, updated: Date.now() })) {
        setLabels(old => new Map([...old].filter(([id]) => list.ids.includes(id))));
      }
    } catch (e) {
      setError(`${message(e)} Сохранённая копия не изменена.`);
    } finally {
      setBusy("");
    }
  }

  useEffect(() => {
    if (!saved?.url || busy || editing || removing || (!saved.entry && !saved.hours)) return;
    let timer: number | undefined;
    const schedule = () => {
      window.clearTimeout(timer);
      if (!active()) return;
      const now = Date.now();
      const entry = saved.entry && !entered.current && now >= Math.max(lastAttempt, saved.updated) + 60000;
      entered.current = true;
      if (!entry && !saved.hours) return;
      const due = entry ? now : Math.max(lastAttempt + 60000, Math.max(attempted.current, saved.updated) + saved.hours * HOUR);
      if (due <= now) {
        void refresh(saved);
      } else if (saved.hours) {
        timer = window.setTimeout(schedule, Math.min(168 * HOUR, due - now));
      }
    };
    const events = ["focus", "blur", "online", "offline", "visibilitychange"];
    events.forEach(event => window.addEventListener(event, schedule));
    timer = window.setTimeout(schedule, 300);
    return () => {
      window.clearTimeout(timer);
      events.forEach(event => window.removeEventListener(event, schedule));
    };
  }, [saved, busy, editing, removing]);

  const known = useMemo(() => {
    const result = new Map(labels);
    for (const app of apps) {
      for (const id of app.app_store_ids ?? []) result.set(id, { id, title: app.title, icon: app.icon_url });
    }
    return result;
  }, [apps, labels]);
  const missing = saved?.ids.filter(id => !known.has(id)).slice(0, 50) ?? [];

  async function lookup() {
    setBusy("Загружаем названия…");
    setError("");
    try {
      const items = await invoke<Label[]>("personal_lookup", { ids: missing });
      const next = new Map(labels);
      missing.forEach(id => next.set(id, null));
      items.forEach(item => next.set(item.id, item));
      setLabels(next);
    } catch {
      setError("iTunes не ответил. Вы по-прежнему можете выбрать приложение по ID.");
    } finally {
      setBusy("");
    }
  }

  const query = filter.trim().toLowerCase();
  const visible = saved?.ids.filter(id => !query || id.includes(query) || known.get(id)?.title.toLowerCase().includes(query));
  return (
    <section className="personal panel mt-5 text-sm" aria-label="Мой каталог">
      <button type="button" className="personal-head" aria-expanded={open} aria-controls="personal-body"
        onClick={() => setOpen(!open)}>
        <BookMarked size={18} className="text-accent-text" />
        <span className="font-semibold">Мой каталог</span>
        <span className="text-xs">{saved ? `${saved.ids.length} ID` : "Добавить список"}</span>
        <span className="ml-auto text-xs" role="status">{busy || (error && !open ? "Требуется внимание" : "")}</span>
        <ChevronDown size={16} className="personal-chevron" />
      </button>
      <div id="personal-body" hidden={!open}>
        {(open || editing) && <div className="personal-content">
          {editing ? <>
            <div className="personal-line">
              {(Object.keys(modes) as Mode[]).map(key => (
                <button key={key} type="button" disabled={!!busy} aria-pressed={mode === key}
                  className="btn-secondary" onClick={() => { if (mode !== key) reset(key); }}>{modes[key]}</button>
              ))}
            </div>
            <p>До 500 App Store ID по 8–12 цифр, не более 64 КБ. Разделяйте номера запятыми, пробелами или переносами строк. Для JSON используйте массив или объект <code>{'{"ids":[12345678,87654321]}'}</code>.</p>
            {mode === "file" ? <label>Файл JSON, GSON или TXT в UTF-8
              <input type="file" accept=".json,.gson,.txt" disabled={!!busy} onChange={event => {
                setFile(event.target.files?.[0] ?? null); setPreview(null); setError("");
              }} />
            </label> : mode === "text" ? <label>Список ID
              <textarea rows={4} disabled={!!busy} value={input} spellCheck={false} onChange={event => {
                setInput(event.target.value); setPreview(null); setError("");
              }} />
            </label> : <label>Прямая HTTPS-ссылка на список
              <input type="password" autoComplete="off" placeholder="https://…" spellCheck={false} disabled={!!busy}
                value={input} onChange={event => { setInput(event.target.value); setPreview(null); setError(""); }} />
              <span className="text-xs">Адрес сохраняется на этом компьютере в открытом виде. Используйте ссылку без секретных ключей.</span>
            </label>}
            {preview && <div className="personal-preview" role="status">
              <strong>Предпросмотр · {preview.ids.length} ID</strong> · Удалено повторов: {preview.duplicates}
              <div className="mt-2 max-h-32 overflow-auto font-mono text-xs" tabIndex={0}>{preview.ids.join(", ")}</div>
            </div>}
            <div className="personal-line">
              {preview ? <button className="btn-primary" onClick={() => {
                if (!persist({ ...preview, updated: Date.now(), url: mode === "url" ? input.trim() : "", hours: 0, entry: false })) return;
                entered.current = true;
                setLabels(new Map()); reset(); setEditing(false);
              }}>{saved ? "Заменить список" : "Сохранить список"}</button> :
                <button className="btn-primary" disabled={!!busy || (mode === "file" ? !file : !input.trim())}
                  onClick={validate}>{busy || "Проверить список"}</button>}
              {saved && <button className="btn-secondary" disabled={!!busy} onClick={() => { reset(); setEditing(false); }}>Отмена</button>}
            </div>
          </> : saved && <>
            <div className="personal-line">
              <span className="mr-auto">{saved.url ? "HTTPS" : "Локальная копия"} · {new Date(saved.updated).toLocaleString("ru-RU")}</span>
              {saved.url && <button className="btn-secondary" disabled={!!busy} onClick={() => refresh(saved)}><RefreshCw size={14} />Обновить</button>}
              <button className="btn-secondary" disabled={!!busy} onClick={() => { reset(); setEditing(true); }}>Другой список</button>
              <button className="btn-secondary" disabled={!!busy} onClick={() => setRemoving(!removing)}>Удалить</button>
            </div>
            {removing && <div className="personal-line">Удалить список и настройки обновления?
              <button className="btn-primary" disabled={!!busy} onClick={() => {
                if (persist(null)) { reset(); setLabels(new Map()); setEditing(true); }
              }}>Да, удалить</button>
              <button className="btn-secondary" onClick={() => setRemoving(false)}>Отмена</button>
            </div>}
            {saved.url && <div className="personal-line">
              <label><input type="checkbox" disabled={!!busy} checked={saved.entry} onChange={e => {
                entered.current = true; persist({ ...saved, entry: e.target.checked });
              }} /> При входе в «Каталог»</label>
              <label>Обновление в активном окне <select disabled={!!busy} value={saved.hours}
                onChange={e => persist({ ...saved, hours: Number(e.target.value) })}>
                <option value={0}>{saved.entry ? "Только при входе" : "Вручную"}</option>
                {Array.from({ length: 168 }, (_, i) => <option key={i} value={i + 1}>Раз в {i + 1} ч</option>)}
              </select></label>
            </div>}
            <div className="personal-line">
              <label className="flex-1">Найти по названию или ID
                <input type="search" value={filter} onChange={e => setFilter(e.target.value)} />
              </label>
              {!!missing.length && <button className="btn-secondary self-end" disabled={!!busy} onClick={lookup}>Загрузить из iTunes · {missing.length} ID</button>}
            </div>
            <p className="text-xs">Выберите ID, чтобы открыть результаты поиска и варианты установки.</p>
            <div className="personal-list">
              {visible?.map(id => {
                const item = known.get(id);
                return <button key={id} onClick={() => { setOpen(false); onSelect(id); }}>
                  {item?.icon && <CachedImage src={item.icon} loading="lazy" alt="" className="h-8 w-8 rounded-lg" />}
                  <span className="min-w-0 truncate">{item?.title || "App Store ID"}</span>
                  <span className="ml-auto tabular-nums">{id}</span><ChevronRight size={14} />
                </button>;
              })}
            </div>
            {!visible?.length && <p>Совпадений нет. Измените название или введите ID.</p>}
          </>}
          {error && <p role="alert" className="font-medium">{error}</p>}
        </div>}
      </div>
    </section>
  );
}
