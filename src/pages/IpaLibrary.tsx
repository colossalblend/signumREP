import { FileArchive, Plus, RefreshCw, Smartphone, X } from "lucide-react";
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
  if (info.families?.length && !info.families.includes(1)) return "Не для iPhone";
  if (!validIosVersion(info.minimum)) return "Минимальная iOS неизвестна";
  const meets = iosSupport(phone?.product_version, info.minimum);
  if (meets === false) return `Нужна iOS ${info.minimum} или новее`;
  return `iOS ${info.minimum}+${meets ? " · Версия iOS подходит" : ""}`;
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
      if (action === "add") setQuery("");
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

  const entries = useMemo(() => {
    const term = query.trim().toLowerCase();
    return (library?.items ?? []).filter(({ filename, info }) =>
      [filename, info?.name, info?.short_name, info?.bundle, info?.version, info?.build].some(v => v?.toLowerCase().includes(term)),
    ).sort((a, b) => title(a).localeCompare(title(b), "ru")
      || (b.info?.version || "").localeCompare(a.info?.version || "", "ru", { numeric: true }));
  }, [library, query]);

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
      <div className="ipa-library-tools">
        <label>Поиск в медиатеке
          <input type="search" className="field" value={query} placeholder="Название, идентификатор, версия или файл"
            onChange={event => setQuery(event.target.value)} />
        </label>
        <span><Smartphone size={16} aria-hidden />{device.label}</span>
      </div>
      {error && <p role="alert">{error}</p>}
      <div role="status" className="ipa-library-status">
        {notice && <p>{notice}</p>}
        {busy === "forget" && <p>Обновляем список…</p>}
        {library?.truncated && <p>Показана часть коллекции. Лимит — 512 IPA и 20 000 записей папки. Нужный файл можно добавить вручную.</p>}
        {library?.exports_unavailable && <p>Папка экспорта недоступна. Проверьте путь в настройках.</p>}
        {!!library?.skipped && <p>Пропущено недоступных или неподходящих файлов: {library.skipped}.</p>}
        {library && <p>Показано: {entries.length} из {library.items.length}</p>}
      </div>
      {!library && busy && <p>Читаем локальные IPA…</p>}
      {library && !entries.length && <div className="ipa-library-empty">
        {library.items.length ? <>Совпадений нет. <button type="button" className="btn-secondary" onClick={() => setQuery("")}>Сбросить поиск</button></>
          : "Добавьте IPA с компьютера или экспортируйте приложение в Signum и обновите список."}
      </div>}
      <ul className="ipa-library-list" aria-label="Локальные IPA" aria-busy={!!busy}>
        {entries.map(entry => {
          const { info, filename, icon } = entry;
          return <li key={entry.id}>
            <div className="ipa-library-icon">
              <FileArchive size={24} aria-hidden />
              {icon && <img key={icon.slice(-48)} src={icon} width={48} height={48} alt="" loading="lazy" onError={e => { e.currentTarget.hidden = true; }} />}
            </div>
            <div className="ipa-library-name">
              <h2><bdi>{title(entry)}</bdi></h2>
              {info && <p><bdi>{info.bundle}</bdi></p>}
              <p>{entry.exported ? "Экспорт" : "Добавлено вручную"}{title(entry) !== filename && <> · <bdi>{filename}</bdi></>}</p>
            </div>
            <div className="ipa-library-version">
              {info ? <>
                <strong>{info.version || info.build || "Версия неизвестна"}{info.version && info.build && ` (${info.build})`}</strong>
                <p>{compatibility(info, device.phone)}</p>
              </> : entry.bytes === null ? "Файл недоступен" : "Не удалось прочитать IPA"}
            </div>
            <span className="ipa-library-size">{entry.bytes === null ? "—" : formatBytes(entry.bytes)}</span>
            <div className="ipa-library-actions">
              <button type="button" className="btn-secondary" disabled={!!busy || !info} onClick={() => void install(entry)}>
                {busy === entry.id ? "Проверяем…" : "Установить"}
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
