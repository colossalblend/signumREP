import { Battery, Cable, Download, HardDrive, List, LoaderCircle, RefreshCw, Save, Search, ShieldCheck, Smartphone, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { deviceModel, deviceDisplayName, deviceSubtitle } from "../lib/deviceNames";
import AppDataBackups, { type BackupActions } from "../components/AppDataBackups";
import DevicePreview from '../components/DevicePreview';
import DeviceStorage from "../components/DeviceStorage";
import DeviceDiagnostics from "../components/DeviceDiagnostics";
import AppTransfer from "../components/AppTransfer";
import DeviceWifiPanel, { connectionLabel } from "../components/DeviceWifiPanel";
import PageHeader from "../components/PageHeader";
import { command, errorMessage } from "../lib/tauri";
import { useDeviceLinks } from "../lib/useDeviceLinks";
import type { BulkInstallResult, DeviceInfo, InstalledApp } from "../types";

export default function Devices() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  // Файл .signumapp / .imazingapp, открытый из системы (см. useOpenedFiles).
  const importPath = searchParams.get("importAppData");
  const clearImportPath = useCallback(() => {
    setSearchParams(params => {
      params.delete("importAppData");
      return params;
    }, { replace: true });
  }, [setSearchParams]);
  const [devices, setDevices] = useState<DeviceInfo[]>([]);
  const [device, setDevice] = useState<DeviceInfo | null>(null);
  const [apps, setApps] = useState<InstalledApp[]>([]);
  const [loading, setLoading] = useState(true);
  const [appsLoading, setAppsLoading] = useState(false);
  const [appsLoaded, setAppsLoaded] = useState(false);
  const [message, setMessage] = useState("");
  const [appSearch, setAppSearch] = useState("");
  const [showOffloadedOnly, setShowOffloadedOnly] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState<string | null>(null);
  // Номер запроса списка приложений: ответ для iPhone, который уже сменили
  // или обновили, не должен попасть на экран.
  const appsRequest = useRef(0);
  const devicesRequest = useRef(0);
  const backups = useRef<BackupActions>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [changing, setChanging] = useState(false);
  const [appsError, setAppsError] = useState("");
  const [expanded, setExpanded] = useState(false);
  const locked = loading || changing || backupBusy || !!restoreBusy;
  const udid = device && !device.udid.startsWith("demo") ? device.udid : null;
  const connection = (devices.find(item => item.udid === device?.udid)?.connection ?? device?.connection ?? "usb").toLowerCase();

  const updateConnection = useCallback((id: string, connection: string) => {
    setDevices(list => list.map(item => item.udid === id ? { ...item, connection } : item));
  }, []);

  const resetApps = useCallback(() => {
    appsRequest.current++;
    setApps([]);
    setAppsLoaded(false);
    setAppsLoading(false);
    setAppsError("");
    setAppSearch("");
    setShowOffloadedOnly(false);
    setExpanded(false);
  }, []);

  const refreshDevices = useCallback(async (showLoading = true) => {
    const request = ++devicesRequest.current;
    setChanging(true);
    if (showLoading) setLoading(true);
    setMessage("");
    try {
      const [list, settings] = await Promise.all([
        command<DeviceInfo[]>("list_connected_devices", { idleOnly: true }),
        command<{ selected_device_udid?: string }>("get_settings"),
      ]);
      if (request !== devicesRequest.current) return;
      const savedUdid = settings.selected_device_udid?.trim();
      // Несколько iPhone без явного выбора: нельзя привязать ожидающие установки
      // к первому ответившему устройству только из-за открытия страницы.
      const selected = list.find(item => item.udid.toLowerCase() === savedUdid?.toLowerCase()) ?? (!savedUdid && list.length === 1 ? list[0] : null);
      if (selected && !savedUdid) {
        await command("select_device", { input: { udid: selected.udid } });
      }
      if (request !== devicesRequest.current) return;
      resetApps();
      setDevices(list);
      setDevice(selected);
    } catch (e) {
      if (request !== devicesRequest.current) return;
      resetApps();
      setDevices([]);
      setDevice(null);
      setMessage(errorMessage(e));
    } finally {
      if (request === devicesRequest.current) {
        setLoading(false);
        setChanging(false);
      }
    }
  }, [resetApps]);

  const selectDevice = useCallback(async (udid: string) => {
    const request = ++devicesRequest.current;
    setChanging(true);
    setMessage("");
    try {
      const picked = await command<DeviceInfo>("select_device", { input: { udid } });
      if (request !== devicesRequest.current) return;
      setDevice(picked);
      if (picked.connection) updateConnection(picked.udid, picked.connection);
      resetApps();
    } catch (e) {
      if (request === devicesRequest.current) setMessage(errorMessage(e));
    } finally {
      if (request === devicesRequest.current) setChanging(false);
    }
  }, [resetApps, updateConnection]);

  const loadApps = useCallback(async () => {
    if (!device || changing || appsLoading) return;
    const request = ++appsRequest.current;
    setAppsLoading(true);
    setAppsError("");
    try {
      const list = await command<InstalledApp[]>("list_installed_apps", { udid: device.udid });
      if (request !== appsRequest.current) return;
      setApps(list.sort((a, b) => (a.name || a.bundle_id).localeCompare(b.name || b.bundle_id, "ru")));
      setAppsLoaded(true);
    } catch (e) {
      if (request !== appsRequest.current) return;
      setApps([]);
      setAppsLoaded(false);
      setAppsError(errorMessage(e));
    } finally {
      if (request === appsRequest.current) setAppsLoading(false);
    }
  }, [device, changing, appsLoading]);

  const visibleApps = apps.filter(app => {
    const query = appSearch.trim().toLowerCase();
    if (showOffloadedOnly && !app.is_placeholder) return false;
    return !query || `${app.name ?? ""} ${app.bundle_id} ${app.version ?? ""} ${app.app_store_id ?? ""}`.toLowerCase().includes(query);
  });

  const offloadedApps = useMemo(() => apps.filter(app => app.is_placeholder), [apps]);

  async function restore(items: InstalledApp[]) {
    if (!items.length || restoreBusy) return;
    setRestoreBusy(items.length === 1 ? items[0].bundle_id : "all");
    setMessage("");
    try {
      const result = await command<BulkInstallResult>("enqueue_placeholder_restore", { input: {
        items: items.map(app => ({
          title: app.name || app.bundle_id,
          bundle_id: app.bundle_id,
          app_store_id: app.app_store_id || null,
        })),
      }});
      if (result.jobIds.length) navigate("/installs");
      else setMessage(result.skipped[0]?.reason || "Не удалось добавить сгруженные приложения в очередь.");
    } catch (e) {
      setMessage(errorMessage(e));
    } finally {
      setRestoreBusy(null);
    }
  }

  useEffect(() => {
    void refreshDevices();
    return () => { ++devicesRequest.current; ++appsRequest.current; };
  }, [refreshDevices]);

  const linkWarning = useDeviceLinks(devices, !locked && !appsLoading, () => void refreshDevices(false));

  async function trust() {
    setChanging(true);
    setMessage(
      "Разблокируйте iPhone. Если появится запрос — нажмите «Доверять» и введите код-пароль. Ждём подтверждение…",
    );
    try {
      setMessage(await command<string>("trust_device"));
      await refreshDevices();
    } catch (e) {
      setChanging(false);
      setMessage(errorMessage(e));
    }
  }

  return (
    <div className="mx-auto max-w-6xl p-7 lg:p-9">
      <PageHeader
        title="Устройства"
        subtitle={devices.length > 1 ? "Выберите iPhone для работы с приложениями" : "Приложения и резервные копии"}
        actions={<button className="btn-secondary" disabled={locked} onClick={() => void refreshDevices()}><RefreshCw size={15} />Обновить</button>}
      />

      {linkWarning && devices.length > 0 && <p role="status" className="mt-3 text-sm text-muted">{linkWarning}</p>}
      {loading ? (
        <div className="panel mt-8 flex min-h-80 flex-col items-center justify-center gap-3">
          <LoaderCircle className="animate-spin text-brand-400" />
          <div className="text-sm text-slate-400">Ищем iPhone…</div>
          <div className="max-w-xs text-center text-xs leading-5 text-slate-500">
            Подключите телефон кабелем и разблокируйте экран
          </div>
        </div>
      ) : devices.length === 0 ? (
        <div className="panel mt-8 flex min-h-80 flex-col items-center justify-center px-8 text-center">
          <div className="rounded-2xl bg-white/5 p-4 text-slate-500"><Cable size={34} /></div>
          <h2 className="mt-4 font-bold">iPhone не найден</h2>
          <p className="mt-2 max-w-md text-sm text-slate-500">
            {message || "Разблокируйте iPhone и подключите его кабелем USB с передачей данных."}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <button className="btn-primary" disabled={locked} onClick={() => void refreshDevices()}><RefreshCw size={16} />Проверить снова</button>
            <button className="btn-secondary" disabled={locked} onClick={() => void trust()}><ShieldCheck size={16} />Доверять устройству</button>
          </div>
        </div>
      ) : null}
      {loading || devices.length === 0 ? null : (
        <>
          {(devices.length > 1 || !device) && (
            <section className="panel mt-8 p-4">
              <h2 className="text-sm font-bold text-slate-200">{device ? "Подключённые iPhone" : "Выберите подключённый iPhone"}</h2>
              <div className="mt-3 grid gap-2 md:grid-cols-2">
                {devices.map(item => (
                  <button
                    key={item.udid}
                    type="button"
                    onClick={() => void selectDevice(item.udid)}
                    disabled={locked || device?.udid === item.udid}
                    aria-pressed={device?.udid === item.udid}
                    className={`flex items-center gap-3 rounded-xl border p-4 text-left transition ${
                      device?.udid === item.udid
                        ? "border-emerald-400/25 bg-emerald-400/[0.05]"
                        : "border-white/[0.06] bg-black/10 hover:border-white/[0.12]"
                    }`}
                  >
                    <Smartphone size={18} className="shrink-0 text-brand-300" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold">{deviceDisplayName(item, devices)}</div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        {deviceSubtitle(item) || "Подключено"}
                      </div>
                    </div>
                    <span className="shrink-0 rounded-lg bg-white/5 px-2 py-1 text-[10px] font-semibold text-slate-400">
                      {connectionLabel(item.connection)}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {device && (
            <section className="panel mt-5 p-4">
              <div className="flex flex-wrap items-center gap-6">
                <div className="h-[168px] w-[85px] shrink-0">
                  <DevicePreview key={device.udid} device={device} />
                </div>
                <div className="min-w-56 flex-1">
                  <h2 className="truncate text-xl font-bold">{device.device_name?.trim() || deviceDisplayName(device, devices)}</h2>
                  <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
                    <Metric icon={<Smartphone />} label="Модель" value={deviceModel(device)} />
                    <Metric icon={<HardDrive />} label="Система" value={device.product_version ? `iOS ${device.product_version}` : "—"} />
                    <DeviceBattery key={device.udid} device={device} connection={connection} locked={locked || appsLoading} />
                  </div>
                  {udid && <DeviceStorage key={udid} udid={udid} connection={connection} locked={locked || appsLoading} />}
                  <DeviceWifiPanel key={device.udid} device={device} locked={locked} onTrust={trust} onConnection={updateConnection} />
                </div>
              </div>
            </section>
          )}

          {message && <p className="mt-4 rounded-xl border border-white/[0.06] bg-white/[0.03] p-3 text-xs text-slate-400">{message}</p>}

        </>
      )}
      {!loading && !devices.some(item => item.udid.startsWith("demo")) && (
        <DeviceDiagnostics key={`${udid}:${connection}:${devices.length}`} udid={udid} locked={locked || appsLoading} onRefresh={() => void refreshDevices()} />
      )}
      <AppDataBackups
        ref={backups}
        udid={changing || restoreBusy ? null : udid}
        deviceName={device ? deviceDisplayName(device, devices) : undefined}
        apps={apps}
        appsLoading={appsLoading}
        appsError={appsError}
        loadApps={loadApps}
        onBusy={setBackupBusy}
        importPath={importPath}
        onImportPathHandled={clearImportPath}
      />
      {!loading && device && (
        <>
          <section className="mt-6 border-t border-white/10 pt-4">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="font-bold">Установленные приложения</h2>
              {expanded && appsLoaded && <div className="flex items-center gap-3 text-xs text-slate-500">
                {offloadedApps.length > 0 && <button type="button" className="text-amber-200 hover:text-amber-100" onClick={() => void restore(offloadedApps)} disabled={locked}>
                  {restoreBusy === "all" ? "Добавляем…" : `Восстановить сгруженные · ${offloadedApps.length}`}
                </button>}
                <span>{apps.length} найдено</span>
              </div>}
              <button className="btn-secondary px-3 py-2 text-xs" disabled={locked} aria-expanded={expanded} onClick={() => {
                if (!expanded && !appsLoaded) void loadApps();
                setExpanded(!expanded);
              }}>
                <List size={15} />{expanded ? "Свернуть" : `Показать${appsLoaded ? ` · ${apps.length}` : " приложения"}`}
              </button>
            </div>
            {!expanded ? null : appsError ? (
              <div role="alert" className="text-sm text-rose-200">{appsError} <button className="btn-secondary" onClick={() => void loadApps()}>Повторить</button></div>
            ) : appsLoading ? (
              <div className="panel flex min-h-40 flex-col items-center justify-center gap-3">
                <LoaderCircle className="animate-spin text-brand-400" />
                <div className="text-sm text-slate-400">Читаем список приложений…</div>
              </div>
            ) : apps.length === 0 ? (
              <div className="panel flex min-h-40 items-center justify-center p-8 text-sm text-slate-500">Приложения не найдены</div>
            ) : (
              <>
                <div className="panel panel-reveal mb-3 flex flex-wrap items-center gap-3 px-4 py-3 transition focus-within:border-brand-400/40">
                  <Search className="shrink-0 text-brand-300" size={17} />
                  <input value={appSearch} onChange={event => setAppSearch(event.target.value)} placeholder="Поиск по приложениям" aria-label="Поиск по установленным приложениям" className="min-w-0 flex-1 bg-transparent text-sm text-theme outline-none placeholder:text-muted" />
                  {appSearch && <button type="button" onClick={() => setAppSearch("")} aria-label="Очистить поиск" className="text-slate-500 hover:text-white"><X size={15} /></button>}
                  <button type="button" aria-pressed={showOffloadedOnly} className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold ${showOffloadedOnly ? "bg-amber-400/15 text-amber-200" : "bg-white/[0.05] text-slate-500 hover:text-white"}`} onClick={() => setShowOffloadedOnly(value => !value)}>
                    Сгруженные
                  </button>
                </div>
                <div className="panel panel-reveal max-h-96 divide-y divide-white/10 overflow-y-auto">
                {visibleApps.map(app => (
                    <div key={app.bundle_id} className="flex items-center justify-between gap-3 px-4 py-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-sm font-semibold">
                          <span className="truncate">{app.name ?? app.bundle_id}</span>
                          {app.is_placeholder && <span className="shrink-0 rounded-md bg-amber-400/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">Сгружено</span>}
                        </div>
                        <div className="mt-1 truncate text-xs text-slate-600">{app.bundle_id}{app.app_store_id ? ` · ${app.app_store_id}` : ""}</div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="rounded-lg bg-white/5 px-2.5 py-1 text-xs text-slate-400">{app.version ?? "—"}</span>
                        {udid && !app.is_placeholder && <button type="button" className="btn-secondary px-3 py-2 text-xs" disabled={locked} onClick={() => backups.current?.save(app)}><Save size={14} />Сохранить данные</button>}
                        {app.is_placeholder && <button type="button" className="btn-secondary px-2.5 py-1.5 text-[11px]" disabled={locked} onClick={() => void restore([app])}>
                          {restoreBusy === app.bundle_id ? <LoaderCircle size={13} className="animate-spin" /> : <Download size={13} />} Восстановить
                        </button>}
                      </div>
                  </div>
                ))}
                </div>
                {visibleApps.length === 0 && (
                  <div className="panel flex flex-col items-center gap-3 p-6 text-center text-sm text-slate-500">
                    Ничего не найдено
                    <button
                      type="button"
                      className="btn-secondary px-3 py-1.5 text-xs"
                      onClick={() => { setAppSearch(""); setShowOffloadedOnly(false); }}
                    >
                      Сбросить фильтр
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
          <details className="border-t border-white/10 py-4">
            <summary className="cursor-pointer text-sm font-semibold">Перенести приложения на новый iPhone</summary>
            <fieldset disabled={locked}><AppTransfer devices={devices} onRefresh={() => refreshDevices(false)} /></fieldset>
          </details>
        </>
      )}
    </div>
  );
}

function DeviceBattery({ device, connection, locked }: { device: DeviceInfo; connection: string; locked: boolean }) {
  const [revision, setRevision] = useState(0);
  const [percent, setPercent] = useState<number | null | undefined>(device.battery_current_capacity ?? undefined);
  useEffect(() => {
    if (connection === "offline") {
      setPercent(null);
      return;
    }
    if (!revision && device.battery_current_capacity != null && connection === (device.connection ?? "usb").toLowerCase()) {
      setPercent(device.battery_current_capacity);
      return;
    }
    setPercent(undefined);
    let active = true;
    command<number | null>("device_battery", { udid: device.udid, connection })
      .then(value => { if (active) setPercent(value); })
      .catch(() => { if (active) setPercent(null); });
    return () => { active = false; };
  }, [device, connection, revision]);
  const value = percent === undefined ? "…" : percent === null ? "Нет данных" : `${percent}%`;
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <Metric icon={<Battery />} label="Заряд" value={value} />
        {!device.udid.startsWith("demo") && <button type="button" title="Обновить заряд" aria-label="Обновить заряд"
          className="btn-secondary p-2" disabled={locked || percent === undefined || connection === "offline"}
          onClick={() => setRevision(n => n + 1)}><RefreshCw size={14} /></button>}
      </div>
      {percent != null && <div aria-hidden className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-500/30">
        <div className="h-full rounded-full bg-brand-400" style={{ width: `${percent}%` }} />
      </div>}
    </div>
  );
}

function Metric({ icon, label, value }: { icon: React.ReactElement; label: string; value: string }) {
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
        <span className="text-brand-300 [&>svg]:size-4">{icon}</span>
        {label}
      </div>
      <div className="mt-1 text-sm font-semibold text-slate-200">{value}</div>
    </div>
  );
}
