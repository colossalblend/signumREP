import { Check, FileUp, Monitor, Search, Type } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { command } from "../lib/tauri";
import { prepareUiFont, uiFontName } from "../lib/uiFont";
import "./fontChoice.css";

type Source = "app" | "system" | "file";
type Props = {
  value: string;
  windows: boolean;
  disabled: boolean;
  loading: boolean;
  onLoadingChange: (loading: boolean) => void;
  onChange: (value: string) => void;
};

export default function FontChoice({ value, windows, disabled, loading, onLoadingChange, onChange }: Props) {
  const id = useId();
  const appButton = useRef<HTMLButtonElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const families = useRef<HTMLDivElement>(null);
  const [source, setSource] = useState<Source>(() => value.startsWith("file:") ? "file"
    : windows && value.startsWith("system:") ? "system" : "app");
  const [name, setName] = useState("");
  const [fonts, setFonts] = useState<string[]>();
  const [query, setQuery] = useState("");
  const [listError, setListError] = useState(false);
  const [error, setError] = useState("");
  const [focusedFamily, setFocusedFamily] = useState("");
  const picking = useRef(0);
  useEffect(() => () => { picking.current++; }, []);

  useEffect(() => {
    let current = true;
    setError("");
    setName("");
    void uiFontName(value).then(label => { if (current) setName(label); }).catch(() => {
      if (current) setError("Сохранённый шрифт недоступен. Выберите файл заново или верните шрифт приложения.");
    });
    return () => { current = false; };
  }, [value]);

  useEffect(() => {
    if (source !== "system" || fonts || listError) return;
    let current = true;
    void command<string[]>("list_ui_fonts").then(names => {
      if (!current) return;
      if (!names.length) setListError(true);
      else setFonts(names.sort(new Intl.Collator("ru", { numeric: true }).compare));
    }).catch(() => { if (current) setListError(true); });
    return () => { current = false; };
  }, [source, listError, fonts]);

  async function pick(chosen: File) {
    const request = ++picking.current;
    onLoadingChange(true);
    setError("");
    try {
      const useFont = await prepareUiFont(chosen);
      if (request === picking.current) onChange(useFont());
    } catch (e) {
      if (request === picking.current) setError(e instanceof Error && !(e instanceof DOMException)
        ? e.message : "Не удалось открыть файл шрифта. Выберите доступный файл.");
    } finally {
      if (request === picking.current) onLoadingChange(false);
    }
  }

  const match = query.trim().toLocaleLowerCase();
  const results = fonts?.filter(f => f.toLocaleLowerCase().includes(match));
  const focusedIndex = results?.indexOf(focusedFamily) ?? -1;
  const selectedIndex = results?.indexOf(value.slice(7)) ?? -1;
  const tabStop = focusedIndex >= 0 ? focusedIndex : Math.max(0, selectedIndex);
  const missing = value.startsWith("system:") && (!windows || (fonts && !fonts.includes(value.slice(7))));
  function reset() {
    setSource("app");
    setError("");
    setQuery("");
    setFocusedFamily("");
    onChange("");
    appButton.current?.focus();
  }
  return (
    <fieldset className="font-choice" disabled={disabled || loading} aria-busy={loading}>
      <legend>Шрифт интерфейса</legend>
      <div className="font-choice-header">
        <div className="sg-segments" role="group" aria-label="Источник шрифта">
          <button ref={appButton} type="button" aria-pressed={source === "app" && !value} onClick={reset}>
            <Type size={15} aria-hidden />Приложение
          </button>
          {windows && <button type="button" aria-pressed={source === "system"} onClick={() => setSource("system")}>
            <Monitor size={15} aria-hidden />Windows
          </button>}
          <button type="button" aria-pressed={source === "file"} onClick={() => setSource("file")}>
            <FileUp size={15} aria-hidden />Из файла
          </button>
        </div>
        {value && <button type="button" className="font-choice-reset" onClick={reset}>Вернуть стандартный</button>}
      </div>
      {source === "system" && <div className="font-browser">
        {listError ? <p role="alert">Не удалось получить шрифты Windows. <button type="button" className="font-choice-reset"
          onClick={() => setListError(false)}>Повторить</button></p>
          : !results ? <p role="status">Читаем список шрифтов…</p> : <>
            <label htmlFor={id} className="font-search">
              <Search size={16} aria-hidden />
              <input id={id} type="search" value={query} onChange={e => setQuery(e.target.value)}
                onKeyDown={event => {
                  if (event.key === "ArrowDown" && results.length) {
                    event.preventDefault();
                    families.current?.querySelector("button")?.focus();
                  }
                }}
                aria-label="Поиск шрифта Windows" placeholder="Поиск по названию шрифта" />
            </label>
            <div ref={families} className="font-families" role="group" aria-label="Установленные шрифты">
              {results.map((family, index) => {
                const key = `system:${family}`;
                return <button type="button" key={family} aria-pressed={key === value} onClick={() => onChange(key)}
                  tabIndex={index === tabStop ? 0 : -1} onFocus={() => setFocusedFamily(family)}
                  onKeyDown={event => {
                    const target = event.key === "ArrowDown" ? index + 1 : event.key === "ArrowUp" ? index - 1
                      : event.key === "Home" ? 0 : event.key === "End" ? results.length - 1 : null;
                    if (target === null) return;
                    event.preventDefault();
                    if (target < 0) document.getElementById(id)?.focus();
                    else families.current?.querySelectorAll("button")[target]?.focus();
                  }}>
                  <span className="truncate">{family}</span>
                  <span aria-hidden style={{ fontFamily: `"${CSS.escape(family)}", sans-serif` }}>Аа Bb</span>
                  {key === value && <Check size={16} aria-hidden />}
                </button>;
              })}
              {!results.length && <p role="status">Нет шрифтов с таким названием.</p>}
            </div>
          </>}
      </div>}
      {source === "file" && <div className="font-import">
        <input hidden ref={file} type="file" accept=".ttf,.otf,.woff,.woff2" onChange={e => {
          const chosen = e.target.files?.[0];
          e.target.value = "";
          if (chosen) void pick(chosen);
        }} />
        <button type="button" className="btn-secondary" onClick={() => file.current?.click()}>
          <FileUp size={16} aria-hidden />{loading ? "Проверяем…" : "Выбрать шрифт"}
        </button>
        <span>TTF, OTF, WOFF или WOFF2 до 16 МБ. Копия хранится на этом компьютере.</span>
      </div>}
      <div className="font-sample">
        <span className="font-sample-letters" aria-hidden>Аа</span>
        <div><p role="status">{missing || !name ? "Шрифт приложения" : name}</p>
          <span className="font-sample-text">Каталог · Установка и подпись · iOS 18.4</span>
        </div>
      </div>
      {(error || missing) && <p className="font-choice-error" role="alert">{error || "Этот шрифт Windows не установлен. Выберите другой."}</p>}
    </fieldset>
  );
}
