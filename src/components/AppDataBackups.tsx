import { listen } from "@tauri-apps/api/event";
import { open, save as saveFileDialog } from "@tauri-apps/plugin-dialog";
import { Archive, Download, FileUp, HardDriveDownload, KeyRound, LoaderCircle, RotateCcw, Save, Trash2, TriangleAlert, Upload, X } from "lucide-react";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import {
  APP_DATA_FILE_FILTER,
  APP_DATA_PROGRESS_EVENT,
  MIN_FILE_PASSWORD,
  SIGNUMAPP_FILTER,
  deviceBackupStatus,
  formatBytes,
  newOperationId,
  sourceLabel,
} from "../lib/appData";
import type { AppDataBackup, AppDataBackupList, AppDataFileSummary, AppDataProgress } from "../lib/appData";
import { command, errorMessage, logUi } from "../lib/tauri";
import type { InstalledApp } from "../types";
import ToggleSwitch from "./ToggleSwitch";

type Props = {
  /** Выбранный iPhone; без него доступны только список, экспорт и импорт. */
  udid?: string | null;
  deviceName?: string;
  apps: InstalledApp[];
  appsLoading: boolean;
  appsError: string;
  loadApps: () => Promise<void>;
  onBusy: (busy: boolean) => void;
  /** Файл, открытый двойным щелчком (.signumapp / .imazingapp). */
  importPath?: string | null;
  onImportPathHandled?: () => void;
};

export type BackupActions = { save: (app: InstalledApp) => void };

type Operation = {
  opId: string;
  kind: "backup" | "restore";
  backupId?: string;
  percent: number;
  message: string;
};

type Panel =
  | { kind: "none" }
  | { kind: "export"; backup: AppDataBackup }
  | { kind: "import"; path: string; summary: AppDataFileSummary | null }
  | { kind: "save"; udid: string };

function formatDate(unix: number): string {
  return unix ? new Date(unix * 1000).toLocaleString("ru-RU", { dateStyle: "medium", timeStyle: "short" }) : "—";
}

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

/** Раздел «Резервные копии данных» на экране «Устройства». */
export default forwardRef<BackupActions, Props>(function AppDataBackups({ udid, deviceName, apps, appsLoading, appsError, loadApps, onBusy, importPath, onImportPathHandled }, ref) {
  const [list, setList] = useState<AppDataBackupList | null>(null);
  const [loadError, setLoadError] = useState("");
  const [panel, setPanel] = useState<Panel>({ kind: "none" });
  const [operation, setOperation] = useState<Operation | null>(null);
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [protect, setProtect] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [saveBundle, setSaveBundle] = useState("");
  const [query, setQuery] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [statusError, setStatusError] = useState("");
  const section = useRef<HTMLElement>(null);
  const listRequest = useRef(0);
  const openedPath = useRef<string | null>(null);
  const busy = working || !!operation;
  useEffect(() => onBusy(busy), [busy, onBusy]);
  const [needsBackupPassword, setNeedsBackupPassword] = useState<boolean | null>(null);
  const opRef = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    const request = ++listRequest.current;
    try {
      const result = await command<AppDataBackupList>("list_app_data_backups");
      if (request !== listRequest.current) return;
      setList(result);
      setLoadError("");
    } catch (e) {
      if (request === listRequest.current) setLoadError(errorMessage(e));
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let alive = true;
    void listen<AppDataProgress>(APP_DATA_PROGRESS_EVENT, event => {
      const p = event.payload;
      if (p.op_id !== opRef.current) return;
      setOperation(prev => (prev && prev.opId === p.op_id ? { ...prev, percent: p.percent, message: p.message } : prev));
    }).then(fn => {
      if (alive) unlisten = fn;
      else fn();
    }).catch(e => { if (alive) setError(`Не удалось подключить индикатор прогресса: ${errorMessage(e)}`); });
    return () => {
      alive = false;
      unlisten?.();
    };
  }, []);

  const resetPanel = useCallback(() => {
    setPanel({ kind: "none" });
    setPassword("");
    setRepeat("");
    setError("");
  }, []);

  useEffect(() => {
    if (panel.kind !== "save") return;
    if (!udid || panel.udid !== udid) {
      resetPanel();
      return;
    }
    let active = true;
    void deviceBackupStatus(udid).then(status => {
      if (!active) return;
      if (status.udid !== udid) setStatusError("Устройство изменилось. Обновите список устройств.");
      else setNeedsBackupPassword(status.will_encrypt);
    }).catch(e => { if (active) setStatusError(errorMessage(e)); });
    return () => { active = false; };
  }, [udid, panel, resetPanel]);

  useEffect(() => {
    if (panel.kind !== "none" || operation) section.current?.scrollIntoView({ block: "start" });
  }, [panel, operation?.opId]);

  // Файл открыт из системы — сразу показываем импорт.
  useEffect(() => {
    if (!importPath) {
      openedPath.current = null;
      return;
    }
    if (busy || openedPath.current === importPath) return;
    openedPath.current = importPath;
    resetPanel();
    setDone("");
    setPanel({ kind: "import", path: importPath, summary: null });
    void inspect(importPath, "");
    onImportPathHandled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [importPath, busy]);

  async function inspect(path: string, filePassword: string) {
    setWorking(true);
    setError("");
    try {
      const summary = await command<AppDataFileSummary>("inspect_app_data_file", {
        input: { path, password: filePassword || null },
      });
      setPanel({ kind: "import", path, summary });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setWorking(false);
    }
  }

  async function pickImport() {
    setDone("");
    resetPanel();
    setWorking(true);
    try {
      const picked = await open({ multiple: false, directory: false, filters: APP_DATA_FILE_FILTER });
      const path = Array.isArray(picked) ? picked[0] : picked;
      if (!path) return;
      setPanel({ kind: "import", path, summary: null });
      await inspect(path, "");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setWorking(false);
    }
  }

  async function runImport() {
    if (panel.kind !== "import" || !panel.summary) return;
    setWorking(true);
    setError("");
    try {
      const imported = await command<AppDataBackup>("import_app_data_file", {
        input: { path: panel.path, password: password || null },
      });
      logUi("импортировал данные приложения", imported.bundle_id);
      resetPanel();
      setDone(`Копия «${imported.app_name || imported.bundle_id}» добавлена. Чтобы вернуть данные на iPhone, нажмите «Восстановить».`);
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setWorking(false);
    }
  }

  const exportReady = !protect || ([...password].length >= MIN_FILE_PASSWORD && password === repeat);

  async function runExport() {
    if (panel.kind !== "export" || !exportReady || busy) return;
    const backup = panel.backup;
    const base = (backup.app_name || backup.bundle_id).replace(/[\\/:*?"<>|]+/g, " ").trim() || "app";
    setWorking(true);
    setError("");
    try {
      const path = await saveFileDialog({
        defaultPath: `${base}${backup.app_version ? ` ${backup.app_version}` : ""}.signumapp`,
        filters: SIGNUMAPP_FILTER,
      });
      if (!path) return;
      const saved = await command<string>("export_app_data_backup", {
        input: { id: backup.id, path, password: protect ? password : null },
      });
      resetPanel();
      setDone(`Файл сохранён: ${fileName(saved)}. ${protect ? "Без пароля его не открыть." : "Файл не зашифрован — храните его в надёжном месте."}`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setWorking(false);
    }
  }

  async function remove(backup: AppDataBackup) {
    if (!window.confirm(`Удалить копию данных «${backup.app_name || backup.bundle_id}» от ${formatDate(backup.created_at)}?`)) return;
    resetPanel();
    setDone("");
    setWorking(true);
    try {
      await command("delete_app_data_backup", { id: backup.id });
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setWorking(false);
    }
  }

  async function restore(backup: AppDataBackup) {
    if (!udid || busy) return;
    const name = backup.app_name || backup.bundle_id;
    if (!window.confirm(
      `Вернуть данные «${name}» из копии от ${formatDate(backup.created_at)} на ${deviceName || "iPhone"} (${udid.slice(-6)})?\n\n`
      + "Текущие данные этого приложения на телефоне будут заменены. Приложение должно быть установлено. "
      + "iPhone перезагрузится. Если телефон откажет из‑за «Локатора», временно выключите «Найти iPhone».",
    )) return;
    const opId = newOperationId();
    opRef.current = opId;
    setDone("");
    resetPanel();
    setCancelling(false);
    setOperation({ opId, kind: "restore", backupId: backup.id, percent: 0, message: "Подключение к iPhone" });
    try {
      await command("restore_app_data_backup", { input: { op_id: opId, id: backup.id, udid } });
      setDone(`Данные «${name}» возвращены. iPhone перезагрузится — после включения откройте приложение.`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      opRef.current = null;
      setOperation(null);
    }
  }

  function openSave(app?: InstalledApp) {
    if (!udid || busy || app?.is_placeholder) return;
    resetPanel();
    setDone("");
    setSaveBundle(app?.bundle_id ?? "");
    setQuery("");
    setStatusError("");
    setNeedsBackupPassword(null);
    setPanel({ kind: "save", udid });
    if (!app) void loadApps();
  }

  useImperativeHandle(ref, () => ({ save: openSave }));

  async function cancel() {
    if (!operation || cancelling) return;
    setCancelling(true);
    try {
      await command("cancel_app_data_operation", { opId: operation.opId });
    } catch (e) {
      if (opRef.current !== operation.opId) return;
      setCancelling(false);
      setError(errorMessage(e));
    }
  }

  async function runSave() {
    const app = selected;
    if (!udid || panel.kind !== "save" || panel.udid !== udid || !app || busy || appsLoading || appsError || needsBackupPassword === null || (needsBackupPassword && !password)) return;
    setCancelling(false);
    const opId = newOperationId();
    opRef.current = opId;
    const backupPassword = needsBackupPassword ? password : null;
    resetPanel();
    setOperation({ opId, kind: "backup", percent: 0, message: "Подключение к iPhone" });
    try {
      const saved = await command<AppDataBackup>("backup_app_data", {
        input: {
          op_id: opId,
          udid,
          bundle_id: app.bundle_id,
          app_name: app.name ?? null,
          app_store_id: app.app_store_id ?? null,
          backup_password: backupPassword || null,
        },
      });
      setDone(`Данные «${saved.app_name || saved.bundle_id}» сохранены: ${formatBytes(saved.total_bytes)}.`);
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      opRef.current = null;
      setOperation(null);
    }
  }

  async function clearCache() {
    if (!window.confirm("Удалить полную копию iPhone, которую Signum держит для быстрых повторов? Сохранённые копии приложений останутся. Следующая копия снова будет полной и займёт больше времени.")) return;
    setWorking(true);
    setDone("");
    try {
      await command("clear_app_data_device_cache");
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setWorking(false);
    }
  }

  const backups = list?.backups ?? [];
  const savable = apps.filter(app => !app.is_placeholder);
  const selected = savable.find(app => app.bundle_id === saveBundle);
  const term = query.trim().toLowerCase();
  const matches = savable.filter(app => !term || `${app.name ?? ""} ${app.bundle_id} ${app.app_store_id ?? ""}`.toLowerCase().includes(term));

  return (
    <section ref={section} className="mt-6 scroll-mt-4" aria-labelledby="app-data-backups-title">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="app-data-backups-title" className="font-bold">Копии данных {list && <span className="ml-1 text-sm font-normal text-slate-400">{backups.length}</span>}</h2>
        </div>
        <div className="flex flex-wrap gap-2">
          {udid && (
            <button type="button" className="btn-primary px-3 py-2 text-xs" disabled={busy || panel.kind === "save"} onClick={() => openSave()}>
              <Save size={14} />Сохранить данные
            </button>
          )}
          <button type="button" className="btn-secondary px-3 py-2 text-xs" disabled={busy} onClick={() => void pickImport()}>
            <FileUp size={14} />Импорт из файла
          </button>
        </div>
      </div>

      {operation && (
        <div className="panel mb-3 p-4" role="status">
          <div className="flex items-center justify-between gap-3 text-xs">
            <span className="flex min-w-0 items-center gap-2 text-slate-200">
              <LoaderCircle size={14} className="shrink-0 animate-spin text-brand-300" />
              <span className="truncate">{operation.kind === "restore" ? "Восстановление" : "Сохранение"} · {operation.message}</span>
            </span>
            <button
              type="button"
              className="shrink-0 text-[11px] text-slate-400 hover:text-white"
              disabled={cancelling} onClick={() => void cancel()}
            >
              {cancelling ? "Отменяем…" : "Отменить"}
            </button>
          </div>
          <progress aria-label="Ход операции" className="mt-3 h-1.5 w-full accent-brand-400" max={100} value={operation.percent || undefined} />
          <p className="mt-2 text-[11px] text-slate-500">Не отключайте iPhone и не блокируйте экран до конца.</p>
        </div>
      )}

      {panel.kind === "save" && panel.udid === udid && (
        <form className="panel mb-3 p-4" onSubmit={event => { event.preventDefault(); void runSave(); }}>
          <PanelHeader title="Сохранить данные приложения" onClose={resetPanel} disabled={working} />
          {appsLoading ? (
            <p role="status" className="mt-4 flex items-center gap-2 text-sm"><LoaderCircle size={16} className="animate-spin" />Читаем приложения с iPhone…</p>
          ) : appsError || !savable.length ? (
            <div className="mt-3 flex items-center justify-between gap-3 text-sm">
              {appsError || "Установите приложение или восстановите сгруженное, затем обновите список."}
              <button type="button" className="btn-secondary" onClick={() => void loadApps()}>Обновить</button>
            </div>
          ) : !selected ? (
            <>
              <label className="mt-3 block text-xs text-slate-300">Поиск по названию или идентификатору
                <input autoFocus type="search" className="field mt-1 w-full" value={query} onChange={event => setQuery(event.target.value)} />
              </label>
              <div className="mt-2 max-h-56 divide-y divide-white/10 overflow-y-auto">
                {matches.map(app => (
                  <button type="button" key={app.bundle_id} className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left hover:bg-white/5 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-400" onClick={() => setSaveBundle(app.bundle_id)}>
                    <span className="min-w-0"><span className="block truncate text-sm font-semibold">{app.name || app.bundle_id}</span><span className="block truncate text-xs text-slate-400">{app.bundle_id}</span></span>
                    <span className="text-xs text-slate-400">{app.version}</span>
                  </button>
                ))}
                {!matches.length && <p className="py-3 text-sm">Нет совпадений. Измените запрос.</p>}
              </div>
            </>
          ) : (
            <>
              <div className="mt-3 flex items-center justify-between gap-3 text-sm">
                <div className="min-w-0"><strong>{selected.name || selected.bundle_id}</strong> {selected.version}<div className="truncate text-xs text-slate-400">{selected.bundle_id}</div></div>
                <button type="button" className="btn-secondary text-xs" onClick={() => { setSaveBundle(""); setPassword(""); }}>Изменить</button>
              </div>
              {statusError ? <div role="alert" className="mt-3 text-sm text-rose-200">{statusError} <button type="button" className="btn-secondary" onClick={() => openSave(selected)}>Повторить</button></div> : needsBackupPassword === null && <p role="status" className="mt-3 text-xs">Проверяем шифрование копий…</p>}
              {needsBackupPassword && (
                <BackupPasswordField value={password} onChange={setPassword} />
              )}
              <p className="mt-3 text-[11px] leading-4 text-slate-500">
                Signum сделает резервную копию iPhone и сохранит из неё данные выбранного приложения. Первая копия может занять долго.
              </p>
              <button
                type="submit"
                className="btn-primary mt-3"
                disabled={!saveBundle || needsBackupPassword === null || (needsBackupPassword && !password)}
              >
                <HardDriveDownload size={15} />Сохранить
              </button>
            </>
          )}
        </form>
      )}

      {panel.kind === "export" && (
        <div className="panel mb-3 p-4">
          <PanelHeader title={`Экспорт в файл · ${panel.backup.app_name || panel.backup.bundle_id}`} onClose={resetPanel} disabled={working} />
          <div className="mt-3 flex items-center justify-between gap-3">
            <span className="text-xs text-slate-300">Защитить файл паролем</span>
            <ToggleSwitch checked={protect} onChange={setProtect} disabled={working} aria-label="Защитить файл паролем" />
          </div>
          {protect ? (
            <>
              <div className="mt-3 grid gap-3 text-xs sm:grid-cols-2">
                <label>Пароль · от {MIN_FILE_PASSWORD} символов<input disabled={working} className="field mt-1 w-full" type="password" autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} /></label>
                <label>Повторите пароль<input disabled={working} className="field mt-1 w-full" type="password" autoComplete="new-password" value={repeat} onChange={e => setRepeat(e.target.value)} onKeyDown={e => { if (e.key === "Enter") void runExport(); }} /></label>
              </div>
              {repeat && password !== repeat && <div className="mt-1 text-[10px] text-rose-300">Пароли не совпадают</div>}
              <p className="mt-2 text-[11px] leading-4 text-slate-500">Восстановить забытый пароль нельзя.</p>
            </>
          ) : (
            <p className="mt-2 flex gap-2 text-[11px] leading-4 text-amber-200/80">
              <TriangleAlert size={13} className="mt-0.5 shrink-0" />В файле личные данные приложения (переписка, вход, история). Без пароля их прочитает любой, у кого окажется файл.
            </p>
          )}
          <button type="button" className="btn-primary mt-3 w-full" disabled={!exportReady || working} onClick={() => void runExport()}>
            {working ? <LoaderCircle size={15} className="animate-spin" /> : <Download size={15} />}
            {working ? "Сохраняем…" : "Сохранить файл .signumapp"}
          </button>
        </div>
      )}

      {panel.kind === "import" && (
        <div className="panel mb-3 p-4">
          <PanelHeader title={fileName(panel.path)} onClose={resetPanel} disabled={working} />
          {working && !panel.summary ? (
            <div className="mt-3 flex items-center gap-2 text-xs text-slate-500"><LoaderCircle size={14} className="animate-spin text-brand-300" />Читаем файл…</div>
          ) : panel.summary?.encrypted && !panel.summary.bundle_id ? (
            <>
              <label className="mt-2 block text-xs text-slate-300">Пароль к файлу
                <input disabled={working} className="field mt-1 w-full" type="password" autoComplete="off" value={password} onChange={e => setPassword(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && password && !working) void inspect(panel.path, password); }} />
              </label>
              <button type="button" className="btn-primary mt-3 w-full" disabled={!password || working} onClick={() => void inspect(panel.path, password)}>
                {working ? <LoaderCircle size={15} className="animate-spin" /> : <KeyRound size={15} />}Открыть
              </button>
            </>
          ) : panel.summary ? (
            <>
              <ul className="mt-3 space-y-1 text-[11px] leading-5 text-slate-400">
                <li>• Приложение: {panel.summary.app_name || panel.summary.bundle_id}{panel.summary.app_version ? `, версия ${panel.summary.app_version}` : ""}</li>
                <li>• {panel.summary.kind === "imazing" ? "Файл iMazing" : "Файл Signum"} · {formatBytes(panel.summary.total_bytes)}, файлов: {panel.summary.file_count}</li>
                {panel.summary.created_at ? <li>• Создан: {formatDate(panel.summary.created_at)}</li> : null}
              </ul>
              {panel.summary.notes.map(note => (
                <p key={note} className="mt-2 flex gap-2 text-[11px] leading-4 text-amber-200/80"><TriangleAlert size={13} className="mt-0.5 shrink-0" />{note}</p>
              ))}
              <button type="button" className="btn-primary mt-3 w-full" disabled={working} onClick={() => void runImport()}>
                {working ? <LoaderCircle size={15} className="animate-spin" /> : <Upload size={15} />}
                {working ? "Импортируем…" : "Добавить в копии"}
              </button>
            </>
          ) : null}
        </div>
      )}

      {error && <div role="alert" className="mb-3 whitespace-pre-line rounded-xl border border-rose-400/20 bg-rose-400/[0.06] p-3 text-[11px] leading-5 text-rose-200">{error}</div>}
      {done && <div role="status" className="mb-3 rounded-xl border border-emerald-400/20 bg-emerald-400/[0.06] p-3 text-[11px] leading-5 text-emerald-200">{done}</div>}

      {loadError ? (
        <div role="alert" className="panel p-4 text-sm text-rose-200">{loadError} <button type="button" className="btn-secondary" disabled={busy} onClick={() => void refresh()}>Повторить</button></div>
      ) : !list ? (
        <div className="panel flex min-h-24 items-center justify-center gap-2 text-xs text-slate-500"><LoaderCircle size={14} className="animate-spin" />Загружаем…</div>
      ) : backups.length === 0 ? (
        <div className="flex items-center gap-2 text-xs text-slate-400">
          <Archive size={16} className="shrink-0" />
          {udid ? "Сохраните данные приложения" : "Подключите iPhone"} или импортируйте файл .signumapp / .imazingapp.
        </div>
      ) : (
        <div className="panel max-h-72 divide-y divide-white/10 overflow-y-auto">
          {backups.map(backup => {
            const busyHere = operation?.backupId === backup.id;
            return (
              <div key={backup.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0 flex-auto">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <span className="truncate">{backup.app_name || backup.bundle_id}</span>
                    {backup.app_version && <span className="shrink-0 rounded-md bg-white/5 px-1.5 py-0.5 text-[10px] font-semibold text-slate-400">{backup.app_version}</span>}
                  </div>
                  <div className="mt-1 truncate text-xs text-slate-500">
                    {formatDate(backup.created_at)} · {formatBytes(backup.total_bytes)} · {sourceLabel(backup)}
                  </div>
                  {backup.device_name && <div className="mt-0.5 truncate text-xs text-slate-400">{backup.device_name}{backup.ios_version ? ` · iOS ${backup.ios_version}` : ""}</div>}
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn-secondary px-3 py-2 text-xs"
                    disabled={!udid || busy}
                    title={udid ? undefined : "Подключите iPhone"}
                    onClick={() => void restore(backup)}
                  >
                    {busyHere ? <LoaderCircle size={13} className="animate-spin" /> : <RotateCcw size={13} />}Восстановить
                  </button>
                  <button
                    type="button"
                    className="btn-secondary px-3 py-1.5 text-[11px]"
                    disabled={busy}
                    onClick={() => { setDone(""); setError(""); setPassword(""); setRepeat(""); setProtect(true); setPanel({ kind: "export", backup }); }}
                  >
                    <Download size={13} />Экспорт
                  </button>
                  <button
                    type="button"
                    className="btn-secondary px-3 py-1.5 text-[11px] text-rose-200"
                    disabled={busy}
                    title="Удалить копию"
                    aria-label={`Удалить копию ${backup.app_name || backup.bundle_id} от ${formatDate(backup.created_at)}`}
                    onClick={() => void remove(backup)}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {list && list.device_cache_bytes > 0 && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-slate-500">
          <span>Полная копия iPhone для быстрых повторов: {formatBytes(list.device_cache_bytes)}</span>
          <button type="button" className="text-brand-300 hover:text-white disabled:opacity-50" disabled={busy || panel.kind !== "none"} onClick={() => void clearCache()}>
            Очистить
          </button>
        </div>
      )}
    </section>
  );
});

function PanelHeader({ title, onClose, disabled }: { title: string; onClose: () => void; disabled?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0 truncate text-xs font-semibold text-slate-100" title={title}>{title}</div>
      <button type="button" className="shrink-0 text-slate-500 hover:text-slate-300" onClick={onClose} disabled={disabled} aria-label="Закрыть">
        <X size={15} />
      </button>
    </div>
  );
}

function BackupPasswordField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <label className="mt-3 block">
      <span className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-slate-300"><KeyRound size={12} />Пароль резервных копий iPhone</span>
      <input className="field w-full" type="password" autoComplete="off" value={value} onChange={e => onChange(e.target.value)} placeholder="Задавали в Finder / iTunes" />
      <span className="mt-1 block text-[10px] leading-4 text-slate-500">Включено «Шифровать локальную копию». Пароль не сохраняется.</span>
    </label>
  );
}
