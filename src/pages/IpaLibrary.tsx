import { ArrowDownToLine, ArrowDownWideNarrow, Archive, CheckCircle2, FileArchive, FolderOpen, HardDrive, Info, Plus, RefreshCw, Search, Smartphone, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import PageHeader from "../components/PageHeader";
import { formatBytes } from "../lib/appData";
import { iosSupport, validIosVersion } from "../lib/catalogVersions";
import { command, errorMessage } from "../lib/tauri";
import type { DeviceInfo } from "../types";
import "./IpaLibrary.css";

type Entry = {
  id: string;
  revision: string;
  filename: string;
  exported: boolean;
  bytes: number | null;
  icon: string | null;
  info: {
    bundle: string;
    name: string | null;
    short_name: string | null;
    version: string | null;
    build: string | null;
    minimum: string | null;
    families: number[] | null;
  } | null;
};

type Library = { items: Entry[]; truncated: boolean; exports_unavailable: boolean; skipped: number };

function title(entry: Entry) {
  return entry.info?.name || entry.info?.short_name || entry.filename;
}

function compatibility(info: NonNullable<Entry["info"]>, phone?: DeviceInfo) {
  if (info.families?.length && !info.families.includes(1)) return { fit: "no", label: "Не для iPhone" };
  if (!validIosVersion(info.minimum)) return { fit: "unknown", label: "Минимальная iOS неизвестна" };
  const meets = iosSupport(phone?.product_version, info.minimum);
  if (meets === false) return { fit: "no", label: `Нужна iOS ${info.minimum} или новее` };
  return { fit: meets ? "yes" : "unknown", label: `iOS ${info.minimum}+${meets ? " · Версия iOS подходит" : ""}` };
}

async function connectedPhone() {
  const [devices, settings] = await Promise.all([
    command<DeviceInfo[]>("list_connected_devices"),
    command<{ selected_device_udid?: string }>("get_settings"),
  ]);
  const phones = devices.filter(d => d.product_type?.startsWith("iPhone"));
  const selected = settings.selected_device_udid?.trim().toLowerCase();
  const phone = selected ? phones.find(d => d.udid.toLowerCase() === selected)
    : phones.length === 1 ? phones[0] : undefined;
  return { phone, label: phone ? [phone.device_name || phone.product_type, phone.product_version && `iOS ${phone.product_version}`].filter(Boolean).join(" · ")
    : phones.length ? "Выберите iPhone в разделе «Устройства»" : "iPhone не обнаружен" };
}

export default function IpaLibrary() {
  const navigate = useNavigate();
  const [library, setLibrary] = useState<Library>();
  const [device, setDevice] = useState<{ phone?: DeviceInfo; label: string }>({ label: "Проверяем подключение…" });
  const [query, setQuery] = useState("");
  const [source, setSource] = useState<"all" | "exports" | "added">("all");
  const [sort, setSort] = useState("name");
  const [busy, setBusy] = useState("refresh");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const active = useRef(false);
  const mounted = useRef(false);

  const refresh = useCallback(async (action: "refresh" | "add" | "forget", forget?: string) => {
    if (active.current) return;
    active.current = true;
    setBusy(action);
    setError("");
    setNotice("");
    try {
      const [data, current] = await Promise.all([
        command<Library>("ipa_library_list", { add: action === "add", forget: forget ?? null }),
        connectedPhone().catch(() => ({ label: "Не удалось проверить iPhone. Обновите список" })),
      ]);
      setDevice(current);
      setLibrary(data);
      if (forget) setNotice("Убрано из списка. Файл остался на диске. Чтобы вернуть его, нажмите «Добавить IPA».");
      if (action === "add") { setQuery(""); setSource("all"); }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      active.current = false;
      setBusy("");
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void refresh("refresh");
    return () => { mounted.current = false; };
  }, [refresh]);

  async function install(entry: Entry) {
    if (active.current) return;
    active.current = true;
    setBusy(entry.id);
    setError("");
    setNotice("");
    try {
      const path = await command<string>("ipa_library_install_path", { id: entry.id, expected: entry.revision });
      if (!mounted.current) return;
      const job = await command<string>("enqueue_local_install", { path });
      if (job && mounted.current) navigate("/installs");
    } catch (e) {
      const message = errorMessage(e);
      if (message !== "Установка отменена") setError(message);
    } finally {
      active.current = false;
      setBusy("");
    }
  }

  const collection = useMemo(() => {
    const items = library?.items ?? [];
    const icons: Entry[] = [];
    let exports = 0, bytes = 0, known = 0;
    for (const item of items) {
      if (item.exported) exports++;
      if (item.bytes != null) { bytes += item.bytes; known++; }
      if (icons.length < 3 && item.icon && !icons.some(other => other.icon === item.icon)) icons.push(item);
    }
    return { all: items.length, exports, added: items.length - exports, icons, known, bytes };
  }, [library]);

  const entries = useMemo(() => {
    const term = query.trim().toLowerCase();
    return (library?.items ?? []).filter(({ filename, info, exported }) =>
      (source === "all" || (source === "exports") === exported) &&
      [filename, info?.name, info?.short_name, info?.bundle, info?.version, info?.build].some(v => v?.toLowerCase().includes(term)),
    ).sort((a, b) => (sort === "size" ? (b.bytes ?? -1) - (a.bytes ?? -1) : 0)
      || title(a).localeCompare(title(b), "ru")
      || (b.info?.version || "").localeCompare(a.info?.version || "", "ru", { numeric: true }));
  }, [library, query, source, sort]);

  return (
    <div className="ipa-library mx-auto max-w-6xl p-7 lg:p-9">
      <PageHeader title="Медиатека IPA" subtitle="Файлы из папки экспорта Signum и IPA, которые вы добавили с компьютера."
        actions={<>
          <button type="button" className="btn-secondary" disabled={!!busy} onClick={() => void refresh("refresh")}>
            <RefreshCw size={16} aria-hidden />{busy === "refresh" ? "Обновляем…" : "Обновить"}
          </button>
          <button type="button" className="btn-primary" disabled={!!busy} onClick={() => void refresh("add")}>
            <Plus size={16} aria-hidden />{busy === "add" ? "Добавляем…" : "Добавить IPA"}
          </button>
        </>} />
      <section className="sg-surface sg-enter ipa-overview" aria-label="Сводка медиатеки">
        <div className="ipa-summary">
          <div className="ipa-stack" aria-hidden>
            {[Archive, FolderOpen, FileArchive].map((Icon, index) => {
              const entry = collection.icons[2 - index];
              return <span key={index}><Icon size={24} />{entry?.icon && <img key={entry.id} src={entry.icon} alt=""
                onLoad={e => { e.currentTarget.hidden = false; }} onError={e => { e.currentTarget.hidden = true; }} />}</span>;
            })}
          </div>
          <div><h2>Локальные файлы</h2><p><HardDrive size={14} aria-hidden />{library ? `IPA: ${collection.all}` : busy ? "Читаем файлы…" : "Список недоступен"}
            {collection.known > 0 && ` · ${collection.known < collection.all ? "не менее " : ""}${formatBytes(collection.bytes)}`}</p></div>
        </div>
        <div className="ipa-phone" data-connected={!!device.phone}>
          <span className="sg-emblem"><Smartphone size={20} aria-hidden /></span>
          <div><h2>Совместимость</h2><p>{!library && !busy ? "Нет данных об устройстве" : device.label}</p></div>
        </div>
      </section>
      <div className="ipa-library-tools">
        <div className="sg-segments" role="group" aria-label="Источник IPA">
          {([["all", "Все"], ["exports", "Экспорт"], ["added", "Добавленные"]] as const).map(([id, label]) =>
            <button type="button" className="sg-focus" key={id} aria-pressed={id === source} onClick={() => setSource(id)}>
              {label}{library && <b>{collection[id]}</b>}
            </button>)}
        </div>
        <label className="ipa-search"><Search size={16} aria-hidden /><span className="sr-only">Поиск в медиатеке</span>
          <input type="search" className="field" value={query} placeholder="Название, версия или файл"
            onChange={event => setQuery(event.target.value)} />
        </label>
        <label className="ipa-sort"><ArrowDownWideNarrow size={16} aria-hidden /><span className="sr-only">Сортировка</span>
          <select className="field" value={sort} onChange={event => setSort(event.target.value)}>
            <option value="name">По имени</option><option value="size">По размеру</option>
          </select>
        </label>
      </div>
      {error && <p role="alert" className="sg-note sg-enter"><Info size={16} aria-hidden />{error}</p>}
      <div role="status" className="ipa-library-status">
        {notice && <p>{notice}</p>}
        {busy === "forget" && <p>Обновляем список…</p>}
        {library?.truncated && <p>Показана часть коллекции. Лимит — 512 IPA и 20 000 записей папки. Нужный файл можно добавить вручную.</p>}
        {library?.exports_unavailable && <p>Папка экспорта недоступна. Проверьте путь в настройках.</p>}
        {!!library?.skipped && <p>Пропущено недоступных или неподходящих файлов: {library.skipped}.</p>}
        {library && query.trim() && <p>Найдено: {entries.length} из {collection[source]}</p>}
      </div>
      {!library && busy && <div className="ipa-placeholder" role="status"><span className="sr-only">Читаем локальные IPA…</span>
        {[1, 2, 3].map(key => <i key={key} aria-hidden />)}</div>}
      {library && !entries.length && <div className="ipa-library-empty sg-surface sg-enter">
        <span className="sg-emblem">{library.items.length ? <Search size={22} /> : <FolderOpen size={22} />}</span>
        <h2>{library.items.length ? "Совпадений нет" : "Добавьте первый IPA"}</h2>
        {library.items.length ? <button type="button" className="btn-secondary" onClick={() => { setQuery(""); setSource("all"); }}>Показать все файлы</button>
          : <><p>Выберите файлы на компьютере. IPA из папки экспорта Signum появятся здесь автоматически при обновлении списка.</p>
            <button type="button" className="btn-secondary" disabled={!!busy} onClick={() => void refresh("add")}><Plus size={16} />Выбрать файлы</button></>}
      </div>}
      <ul className="ipa-library-list" aria-label="Локальные IPA" aria-busy={!!busy}>
        {entries.map(entry => {
          const { info, filename, icon } = entry;
          const support = info && compatibility(info, device.phone);
          return <li key={entry.id}>
            <div className="ipa-library-icon">
              <FileArchive size={24} aria-hidden />
              {icon && <img src={icon} width={48} height={48} alt="" loading="lazy" onLoad={e => { e.currentTarget.hidden = false; }} onError={e => { e.currentTarget.hidden = true; }} />}
            </div>
            <div className="ipa-library-name">
              <h2><bdi>{title(entry)}</bdi></h2>
              {info && <p><bdi>{info.bundle}</bdi></p>}
              <p>{entry.exported ? "Экспорт" : "Добавлено вручную"}{title(entry) !== filename && <> · <bdi>{filename}</bdi></>}</p>
            </div>
            <div className="ipa-library-version">
              {info ? <>
                <strong>{info.version || info.build || "Версия неизвестна"}{info.version && info.build && ` (${info.build})`}</strong>
                {support && <p className="sg-compatibility" data-fit={support.fit}>
                  {support.fit === "yes" ? <CheckCircle2 size={14} aria-hidden /> : <Info size={14} aria-hidden />}{support.label}</p>}
              </> : entry.bytes === null ? "Файл недоступен" : "Не удалось прочитать IPA"}
            </div>
            <span className="ipa-library-size">{entry.bytes === null ? "—" : formatBytes(entry.bytes)}</span>
            <div className="ipa-library-actions">
              <button type="button" className="btn-secondary" disabled={!!busy || !info} onClick={() => void install(entry)}
                aria-label={`${busy === entry.id ? "Проверяем" : "Установить"} ${title(entry)}, ${filename}`}>
                <ArrowDownToLine size={15} aria-hidden />{busy === entry.id ? "Проверяем…" : "Установить"}
              </button>
              <button type="button" className="btn-secondary" disabled={!!busy} title="Убрать из списка, сохранив файл"
                aria-label={`Убрать ${filename} из списка, сохранив файл`} onClick={() => void refresh("forget", entry.id)}>
                <X size={16} aria-hidden />
              </button>
            </div>
          </li>;
        })}
      </ul>
    </div>
  );
}
