import { listen } from "@tauri-apps/api/event";
import { open, save as saveFileDialog } from "@tauri-apps/plugin-dialog";
import { Archive, Download, FileUp, HardDriveDownload, KeyRound, LoaderCircle, RotateCcw, Save, Trash2, TriangleAlert, Upload, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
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
import SelectMenu from "./SelectMenu";
import ToggleSwitch from "./ToggleSwitch";

type Props = {
  /** Выбранный iPhone; без него доступны только список, экспорт и импорт. */
  udid?: string | null;
  /** Установленные приложения (если список уже загружен) — для «Сохранить данные». */
  apps?: InstalledApp[];
  /** Файл, открытый двойным щелчком (.signumapp / .imazingapp). */
  importPath?: string | null;
  onImportPathHandled?: () => void;
};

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
  | { kind: "save" };

function formatDate(unix: number): string {
  return unix ? new Date(unix * 1000).toLocaleString("ru-RU", { dateStyle: "medium", timeStyle: "short" }) : "—";
}

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

/** Раздел «Резервные копии данных» на экране «Устройства». */
export default function AppDataBackups({ udid, apps = [], importPath, onImportPathHandled }: Props) {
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
  const [needsBackupPassword, setNeedsBackupPassword] = useState<boolean | null>(null);
  const opRef = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setList(await command<AppDataBackupList>("list_app_data_backups"));
      setLoadError("");
    } catch (e) {
      setLoadError(errorMessage(e));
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
    }).catch(() => undefined);
    return () => {
      alive = false;
      unlisten?.();
    };
  }, []);

  const resetPanel = () => {
    setPanel({ kind: "none" });
    setPassword("");
    setRepeat("");
    setError("");
  };

  // Файл открыт из системы — сразу показываем импорт.
  useEffect(() => {
    if (!importPath) return;
    setDone("");
    setError("");
    setPassword("");
    setPanel({ kind: "import", path: importPath, summary: null });
    void inspect(importPath, "");
    onImportPathHandled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [importPath]);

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
    setError("");
    const picked = await open({ multiple: false, directory: false, filters: APP_DATA_FILE_FILTER });
    const path = Array.isArray(picked) ? picked[0] : picked;
    if (!path) return;
    setPassword("");
    setPanel({ kind: "import", path, summary: null });
    await inspect(path, "");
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
    if (panel.kind !== "export" || !exportReady) return;
    const backup = panel.backup;
    const base = (backup.app_name || backup.bundle_id).replace(/[\\/:*?"<>|]+/g, " ").trim() || "app";
    const path = await saveFileDialog({
      defaultPath: `${base}${backup.app_version ? ` ${backup.app_version}` : ""}.signumapp`,
      filters: SIGNUMAPP_FILTER,
    });
    if (!path) return;
    setWorking(true);
    setError("");
    try {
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
    setError("");
    try {
      await command("delete_app_data_backup", { id: backup.id });
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function restore(backup: AppDataBackup) {
    if (!udid || operation) return;
    const name = backup.app_name || backup.bundle_id;
    if (!window.confirm(
      `Вернуть на iPhone данные «${name}» из копии от ${formatDate(backup.created_at)}?\n\n`
      + "Текущие данные этого приложения на телефоне будут заменены. Приложение должно быть установлено. "
      + "iPhone перезагрузится. Если телефон откажет из‑за «Локатора», временно выключите «Найти iPhone».",
    )) return;
    const opId = newOperationId();
    opRef.current = opId;
    setDone("");
    setError("");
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

  async function openSave() {
    setDone("");
    setError("");
    setPassword("");
    setNeedsBackupPassword(null);
    setPanel({ kind: "save" });
    try {
      setNeedsBackupPassword((await deviceBackupStatus(udid)).will_encrypt);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function runSave() {
    const app = apps.find(item => item.bundle_id === saveBundle);
    if (!udid || !app || operation) return;
    const opId = newOperationId();
    opRef.current = opId;
    const backupPassword = password;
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
    try {
      await command("clear_app_data_device_cache");
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  const backups = list?.backups ?? [];
  const savable = apps.filter(app => !app.is_placeholder);

  return (
    <section className="mt-8" aria-labelledby="app-data-backups-title">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="app-data-backups-title" className="font-bold">Резервные копии данных</h2>
          <p className="mt-0.5 text-xs text-slate-500">Данные приложений: копии перед откатом версии, сохранённые вручную и импортированные из файлов</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {udid && (
            <button type="button" className="btn-secondary px-3 py-2 text-xs" disabled={!!operation || working} onClick={() => void openSave()}>
              <Save size={14} />Сохранить данные
            </button>
          )}
          <button type="button" className="btn-secondary px-3 py-2 text-xs" disabled={working} onClick={() => void pickImport()}>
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
              onClick={() => void command("cancel_app_data_operation", { opId: operation.opId })}
            >
              Отменить
            </button>
          </div>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10">
            <div className="h-full rounded-full bg-brand-400 transition-all" style={{ width: `${Math.max(2, Math.min(100, operation.percent))}%` }} />
          </div>
          <p className="mt-2 text-[11px] text-slate-500">Не отключайте iPhone и не блокируйте экран до конца.</p>
        </div>
      )}

      {panel.kind === "save" && (
        <div className="panel mb-3 p-4">
          <PanelHeader title="Сохранить данные приложения" onClose={resetPanel} disabled={working} />
          {savable.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500">Сначала нажмите «Показать приложения» ниже — Signum прочитает список с iPhone.</p>
          ) : (
            <>
              <div className="mt-3">
                <SelectMenu
                  value={saveBundle}
                  onChange={setSaveBundle}
                  placeholder="Выберите приложение"
                  aria-label="Приложение"
                  options={savable.map(app => ({ value: app.bundle_id, label: app.name || app.bundle_id, hint: app.version ?? undefined }))}
                />
              </div>
              {needsBackupPassword && (
                <BackupPasswordField value={password} onChange={setPassword} />
              )}
              <p className="mt-3 text-[11px] leading-4 text-slate-500">
                Signum сделает резервную копию iPhone и сохранит из неё данные выбранного приложения. Первая копия может занять долго.
              </p>
              <button
                type="button"
                className="btn-primary mt-3 w-full"
                disabled={!saveBundle || needsBackupPassword === null || (needsBackupPassword && !password)}
                onClick={() => void runSave()}
              >
                <HardDriveDownload size={15} />Сохранить
              </button>
            </>
          )}
        </div>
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
              <input className="field mt-3 w-full" type="password" autoComplete="new-password" placeholder={`Пароль к файлу (не меньше ${MIN_FILE_PASSWORD} символов)`} value={password} onChange={e => setPassword(e.target.value)} />
              <input className="field mt-2 w-full" type="password" autoComplete="new-password" placeholder="Повторите пароль" value={repeat} onChange={e => setRepeat(e.target.value)} onKeyDown={e => { if (e.key === "Enter") void runExport(); }} />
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
              <p className="mt-2 text-xs text-slate-400">Файл защищён паролем.</p>
              <input className="field mt-3 w-full" type="password" autoComplete="off" placeholder="Пароль к файлу" value={password} onChange={e => setPassword(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && password) void inspect(panel.path, password); }} />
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
        <div className="panel p-6 text-sm text-rose-200">{loadError}</div>
      ) : !list ? (
        <div className="panel flex min-h-24 items-center justify-center gap-2 text-xs text-slate-500"><LoaderCircle size={14} className="animate-spin" />Загружаем…</div>
      ) : backups.length === 0 ? (
        <div className="panel flex flex-col items-center gap-2 p-8 text-center">
          <Archive size={26} className="text-slate-500" />
          <p className="max-w-md text-sm text-slate-500">
            Копий пока нет. Они появятся при откате версии с сохранением данных, после «Сохранить данные» или импорта файла .signumapp / .imazingapp.
          </p>
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {backups.map(backup => {
            const busyHere = operation?.backupId === backup.id;
            return (
              <div key={backup.id} className="panel flex flex-col gap-3 p-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <span className="truncate">{backup.app_name || backup.bundle_id}</span>
                    {backup.app_version && <span className="shrink-0 rounded-md bg-white/5 px-1.5 py-0.5 text-[10px] font-semibold text-slate-400">{backup.app_version}</span>}
                  </div>
                  <div className="mt-1 truncate text-xs text-slate-500">
                    {formatDate(backup.created_at)} · {formatBytes(backup.total_bytes)} · {sourceLabel(backup)}
                  </div>
                  {backup.device_name && <div className="mt-0.5 truncate text-[11px] text-slate-600">{backup.device_name}{backup.ios_version ? ` · iOS ${backup.ios_version}` : ""}</div>}
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn-primary px-3 py-1.5 text-[11px]"
                    disabled={!udid || !!operation}
                    title={udid ? undefined : "Подключите iPhone"}
                    onClick={() => void restore(backup)}
                  >
                    {busyHere ? <LoaderCircle size={13} className="animate-spin" /> : <RotateCcw size={13} />}Восстановить
                  </button>
                  <button
                    type="button"
                    className="btn-secondary px-3 py-1.5 text-[11px]"
                    disabled={!!operation || working}
                    onClick={() => { setDone(""); setError(""); setPassword(""); setRepeat(""); setProtect(true); setPanel({ kind: "export", backup }); }}
                  >
                    <Download size={13} />Экспорт в файл
                  </button>
                  <button
                    type="button"
                    className="btn-secondary px-3 py-1.5 text-[11px] text-rose-200"
                    disabled={!!operation}
                    onClick={() => void remove(backup)}
                  >
                    <Trash2 size={13} />Удалить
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
          <button type="button" className="text-brand-300 hover:text-white disabled:opacity-50" disabled={!!operation} onClick={() => void clearCache()}>
            Очистить
          </button>
        </div>
      )}
    </section>
  );
}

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
