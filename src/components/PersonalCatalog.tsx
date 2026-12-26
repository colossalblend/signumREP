import { invoke } from "@tauri-apps/api/core";
import { AlertTriangle, BookMarked, ChevronDown, ChevronRight, FolderOpen, RefreshCw } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useNavigate } from "react-router-dom";
import type { CatalogFeed } from "../types";
import CachedImage from "./CachedImage";
import SelectMenu from "./SelectMenu";
import "./personalCatalog.css";

const KEY = "signum.personalCatalog.v1";
const MAX_BYTES = 65536;
const HOUR = 3600000;
const intervals = Array.from({ length: 168 }, (_, i) => ({ value: String(i + 1), label: `Раз в ${i + 1} ч` }));
const modes = { file: "Из файла", text: "Вставить ID", url: "По ссылке" };
type Mode = keyof typeof modes;
const tabs = Object.keys(modes) as Mode[];
type List = { ids: string[]; duplicates: number };
type Saved = List & { url: string; updated: number; entry: boolean; hours: number };
type Label = { id: string; title: string; icon?: string | null };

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

export default function PersonalCatalog() {
  const navigate = useNavigate();
  const uid = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const previewBox = useRef<HTMLDivElement>(null);
  const listBox = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLButtonElement>(null);
  const [saved, setSaved] = useState(readCache);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(!saved);
  const [mode, setMode] = useState<Mode>("file");
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState("");
  const [url, setUrl] = useState("");
  const input = mode === "url" ? url : text;
  const [preview, setPreview] = useState<List | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");
  const [activeId, setActiveId] = useState("");
  const [confirmation, setConfirmation] = useState<"remove" | "replace" | null>(null);
  const [feedApps, setCachedApps] = useState<CatalogFeed["apps"] | null>(null);
  const [labels, setLabels] = useState<Map<string, Label | null>>(new Map());
  const entered = useRef(false);
  const attempted = useRef(0);
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const showingList = open && !editing && !!saved;
  useEffect(() => {
    if (!showingList) {
      setCachedApps(null);
      return;
    }
    let cancelled = false;
    invoke<CatalogFeed | null>("cached_catalog_feed").then(
      feed => { if (!cancelled) setCachedApps(feed?.apps ?? []); },
      () => { if (!cancelled) setCachedApps([]); },
    );
    return () => { cancelled = true; };
  }, [showingList]);

  useEffect(() => {
    if (preview) previewBox.current?.focus();
  }, [preview]);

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

  function invalidate() {
    setPreview(null);
    setError("");
    setConfirmation(null);
  }

  function reset() {
    setMode("file");
    setText("");
    setUrl("");
    setFile(null);
    setFilter("");
    setActiveId("");
    invalidate();
  }

  function selectTab(next: Mode) {
    if (mode === next) return;
    setMode(next);
    invalidate();
  }

  function moveTab(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const index = tabs.indexOf(mode);
    let next: Mode;
    switch (event.key) {
      case "Home": next = tabs[0]; break;
      case "End": next = tabs[tabs.length - 1]; break;
      case "ArrowLeft": next = tabs[(index + tabs.length - 1) % tabs.length]; break;
      case "ArrowRight": next = tabs[(index + 1) % tabs.length]; break;
      default: return;
    }
    event.preventDefault();
    selectTab(next);
    document.getElementById(`${uid}-tab-${next}`)?.focus();
  }

  function checkOnEnter(event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    if (mode === "text" && !event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    if (!event.repeat && !busy && !preview && input.trim()) void validate();
  }

  function save() {
    if (!preview || (saved && confirmation !== "replace")) return;
    if (!persist({ ...preview, updated: Date.now(), url: mode === "url" ? url.trim() : "", hours: 0, entry: false })) return;
    entered.current = true;
    setLabels(new Map());
    reset();
    setEditing(false);
    head.current?.focus();
  }

  function cancelConfirmation() {
    setConfirmation(null);
    setError("");
    head.current?.focus();
  }

  async function validate() {
    setBusy("Проверяем список…");
    setError("");
    setPreview(null);
    try {
      if (mode === "file") {
        if (!file || !/\.(json|gson|txt)$/i.test(file.name)) return setError("Выберите файл JSON, GSON или TXT.");
        if (file.size > MAX_BYTES) return setError("Файл больше 64 КБ. Сократите список.");
        let contents: string;
        try {
          contents = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
        } catch {
          return setError("Не удалось прочитать файл. Сохраните его в UTF-8 и выберите заново.");
        }
        setPreview(await check(contents, null));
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
    if (!showingList || !saved?.url || busy || confirmation || (!saved.entry && !saved.hours)) return;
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
  }, [saved, busy, showingList, confirmation]);

  const known = useMemo(() => {
    const result = new Map(labels);
    for (const app of feedApps ?? []) {
      for (const id of app.app_store_ids ?? []) result.set(id, { id, title: app.title, icon: app.icon_url });
    }
    return result;
  }, [feedApps, labels]);
  const missing = feedApps && saved ? saved.ids.filter(id => !known.has(id)).slice(0, 50) : [];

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
  const visible = saved?.ids.filter(id => !query || id.includes(query) || known.get(id)?.title.toLowerCase().includes(query)) ?? [];
  const currentId = visible.includes(activeId) ? activeId : visible[0];

  function moveInList(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    let next: number;
    switch (event.key) {
      case "Home": next = 0; break;
      case "End": next = visible.length - 1; break;
      case "ArrowUp": next = Math.max(0, index - 1); break;
      case "ArrowDown": next = Math.min(visible.length - 1, index + 1); break;
      default: return;
    }
    event.preventDefault();
    listBox.current?.querySelectorAll("button")[next]?.focus();
  }

  return (
    <section className="personal panel mt-5 text-sm" aria-labelledby={`${uid}-title`} onKeyDown={event => {
      if (event.key === "Enter" && event.repeat && event.target instanceof HTMLButtonElement) event.preventDefault();
      if (event.key === "Escape" && confirmation) {
        event.preventDefault();
        cancelConfirmation();
      }
    }}>
      <h2>
        <button ref={head} type="button" className="personal-head" aria-expanded={open} aria-controls={`${uid}-body`}
          onClick={() => { entered.current = false; setConfirmation(null); setOpen(!open); }}>
          <BookMarked size={22} className="text-accent-text" aria-hidden />
          <span id={`${uid}-title`} className="font-bold">Мой каталог</span>
          <span className="personal-summary text-xs">{saved ? `${saved.ids.length} ID` : "Добавить список"}</span>
          <span className="ml-auto text-xs" role="status">{busy || (error && !open ? "Требуется внимание" : "")}</span>
          <ChevronDown size={16} className="personal-chevron" aria-hidden />
        </button>
      </h2>
      <div id={`${uid}-body`} hidden={!open} aria-busy={!!busy}>
        {open && <div className="personal-content">
          {confirmation && saved ? <div role="group" aria-labelledby={`${uid}-confirm`} className="personal-confirm">
            <p id={`${uid}-confirm`}>{confirmation === "remove" ? "Удалить список и настройки обновления?" :
              `Заменить текущий список (${saved.ids.length} ID) новым (${preview?.ids.length} ID)? Настройки обновления будут сброшены.`}</p>
            <div className="personal-line">
              <button type="button" className="btn-secondary" autoFocus onClick={cancelConfirmation}>Отмена</button>
              <button type="button" className="btn-primary" onClick={() => {
                if (confirmation === "replace") save();
                else if (persist(null)) { reset(); setLabels(new Map()); setEditing(true); head.current?.focus(); }
              }}>{confirmation === "remove" ? "Да, удалить" : "Да, заменить"}</button>
            </div>
          </div> : editing ? <>
            <div role="tablist" aria-label="Источник списка" className="personal-tabs">
              {tabs.map(key => (
                <button key={key} type="button" role="tab" id={`${uid}-tab-${key}`} aria-controls={`${uid}-panel-${key}`}
                  disabled={!!busy} aria-selected={mode === key} tabIndex={mode === key ? 0 : -1}
                  onKeyDown={moveTab} onClick={() => selectTab(key)}>{modes[key]}</button>
              ))}
            </div>
            <div role="tabpanel" id={`${uid}-panel-file`} aria-labelledby={`${uid}-tab-file`} hidden={mode !== "file"}>
              <div className="personal-file">
                <input ref={fileInput} hidden type="file" accept=".json,.gson,.txt" aria-label="Файл списка" disabled={!!busy}
                  onChange={event => {
                    const selected = event.currentTarget.files?.[0];
                    if (!selected) return;
                    event.currentTarget.value = "";
                    setFile(selected); invalidate();
                  }} />
                <button type="button" className="btn-secondary" disabled={!!busy} onClick={() => fileInput.current?.click()}
                  aria-describedby={`${uid}-filename ${uid}-format ${uid}-rules`}>
                  <FolderOpen size={16} aria-hidden />Выбрать файл
                </button>
                <div className="min-w-0">
                  <div id={`${uid}-filename`} role="status" className="truncate font-medium" title={file?.name}>
                    <bdi>{file?.name ?? "Файл не выбран"}</bdi>
                  </div>
                  <div id={`${uid}-format`} className="personal-note">JSON, GSON или TXT в UTF-8</div>
                </div>
              </div>
            </div>
            <div role="tabpanel" id={`${uid}-panel-text`} aria-labelledby={`${uid}-tab-text`} hidden={mode !== "text"}>
              <label htmlFor={`${uid}-ids`}>Список ID</label>
              <textarea id={`${uid}-ids`} className="field mt-2" rows={4} readOnly={!!busy} value={text} spellCheck={false}
                aria-describedby={`${uid}-rules`} aria-keyshortcuts="Control+Enter Meta+Enter" onKeyDown={checkOnEnter}
                onChange={event => { setText(event.target.value); invalidate(); }} />
            </div>
            <div role="tabpanel" id={`${uid}-panel-url`} aria-labelledby={`${uid}-tab-url`} hidden={mode !== "url"}>
              <label htmlFor={`${uid}-url`}>Прямая HTTPS-ссылка на список</label>
              <input id={`${uid}-url`} className="field mt-2" type="password" autoComplete="off" placeholder="https://…"
                spellCheck={false} readOnly={!!busy} value={url} aria-describedby={`${uid}-privacy ${uid}-rules`}
                onKeyDown={checkOnEnter} onChange={event => { setUrl(event.target.value); invalidate(); }} />
              <p className="personal-note mt-2" id={`${uid}-privacy`}>Адрес сохраняется на этом компьютере в открытом виде. Используйте ссылку без секретных ключей.</p>
            </div>
            <p className="personal-note" id={`${uid}-rules`}>До 500 App Store ID по 8–12 цифр, не более 64 КБ. Разделяйте номера запятыми, пробелами или переносами строк. Для JSON используйте массив или объект <code>{'{"ids":[12345678,87654321]}'}</code>.</p>
            {preview && <div className="personal-preview">
              <div role="status"><strong>Предпросмотр · {preview.ids.length} ID</strong> · Удалено повторов: {preview.duplicates}</div>
              <div ref={previewBox} role="region" aria-label="Проверенные ID" className="mt-2 max-h-32 overflow-auto font-mono text-xs" tabIndex={0}>{preview.ids.join(", ")}</div>
            </div>}
            <div className="personal-line">
              {preview ? <button type="button" className="btn-primary" onClick={() => saved ? setConfirmation("replace") : save()}>
                {saved ? "Заменить список" : "Сохранить список"}</button> :
                <button type="button" className="btn-primary" disabled={!!busy || (mode === "file" ? !file : !input.trim())}
                  onClick={validate}>{busy || "Проверить список"}</button>}
              {saved && <button type="button" className="btn-secondary" disabled={!!busy} onClick={() => {
                reset(); setEditing(false); head.current?.focus();
              }}>Отмена</button>}
            </div>
          </> : saved && <>
            <div className="personal-line">
              <span className="mr-auto">{saved.url ? "HTTPS" : "Локальная копия"} · {new Date(saved.updated).toLocaleString("ru-RU")}</span>
              {saved.url && <button type="button" className="btn-secondary" disabled={!!busy} onClick={() => refresh(saved)}>
                <RefreshCw size={14} aria-hidden />Обновить</button>}
              <button type="button" className="btn-secondary" disabled={!!busy} onClick={() => {
                reset(); setEditing(true); head.current?.focus();
              }}>Другой список</button>
              <button type="button" className="btn-secondary" disabled={!!busy} onClick={() => setConfirmation("remove")}>Удалить</button>
            </div>
            {saved.url && <div className="personal-line">
              <label><input type="checkbox" disabled={!!busy} checked={saved.entry} onChange={e => {
                entered.current = true; persist({ ...saved, entry: e.target.checked });
              }} /> Обновлять при раскрытии списка</label>
              <div className="min-w-0 flex-1 basis-60">Пока список открыт
                <SelectMenu className="mt-2" disabled={!!busy} value={String(saved.hours)}
                  aria-label="Период обновления открытого списка" searchPlaceholder="Найти интервал в часах"
                  options={[{ value: "0", label: saved.entry ? "Только при раскрытии" : "Вручную" }, ...intervals]}
                  onChange={hours => persist({ ...saved, hours: Number(hours) })} />
              </div>
            </div>}
            <div className="personal-line">
              <label className="personal-search">Найти по названию или ID
                <input type="search" className="field mt-2" value={filter} onChange={e => setFilter(e.target.value)}
                  aria-describedby={`${uid}-hint`} onKeyDown={event => {
                    if (event.nativeEvent.isComposing || (event.key !== "Enter" && event.key !== "ArrowDown")) return;
                    event.preventDefault();
                    if (!event.repeat) listBox.current?.querySelector("button")?.focus();
                  }} />
              </label>
              {!!missing.length && <button type="button" className="btn-secondary self-end" disabled={!!busy} onClick={lookup}>Загрузить из iTunes · {missing.length} ID</button>}
            </div>
            <p className="personal-note" id={`${uid}-hint`}>Выберите приложение, чтобы открыть поиск в каталоге. В списке используйте стрелки ↑ и ↓, для перехода — Enter.</p>
            <div className="personal-list" ref={listBox} role="group" aria-label="Сохранённые приложения" aria-describedby={`${uid}-hint`}>
              {visible.map((id, index) => {
                const item = known.get(id);
                return <button key={id} type="button" tabIndex={id === currentId ? 0 : -1} onFocus={() => setActiveId(id)}
                  onKeyDown={event => moveInList(event, index)} onClick={() => navigate(`/?q=${encodeURIComponent(id)}`)}>
                  {item?.icon && <CachedImage src={item.icon} loading="lazy" alt="" className="h-8 w-8 shrink-0 rounded-lg" />}
                  <span className="min-w-0 truncate">{item?.title || "App Store ID"}</span>
                  <span className="ml-auto tabular-nums">{id}</span><ChevronRight size={14} aria-hidden />
                </button>;
              })}
            </div>
            {!visible.length && <p role="status">Совпадений нет. Измените название или введите ID.</p>}
          </>}
          {error && <p role="alert" className="personal-error"><AlertTriangle size={16} aria-hidden />{error}</p>}
        </div>}
      </div>
    </section>
  );
}
