import { HardDrive, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { gigabytes, storageUsage } from "../lib/deviceInsights";
import { catalogCommand } from "../lib/catalogRequest";

export default function DeviceStorage({ udid, connection, locked }: { udid: string; connection: string; locked: boolean }) {
  const [revision, setRevision] = useState(0);
  const [usage, setUsage] = useState<ReturnType<typeof storageUsage>>();
  useEffect(() => {
    if (connection === "offline") {
      setUsage(null);
      return;
    }
    const request = new AbortController();
    setUsage(undefined);
    void catalogCommand<{ total: number; free: number } | null>("device_storage", { udid, connection }, request.signal)
      .then(data => { if (!request.signal.aborted) setUsage(storageUsage(data)); }, () => { if (!request.signal.aborted) setUsage(null); });
    return () => request.abort();
  }, [udid, connection, revision]);

  const percent = usage && 100 * usage.used / usage.total;
  return (
    <div className="device-storage">
      <div role="status">
        <div className="device-storage-heading">
          <h3><HardDrive size={16} aria-hidden />Хранилище</h3>
          {percent != null && <span>{Math.round(percent)}%</span>}
        </div>
        {usage ? <>
          <div className="device-storage-track" aria-hidden>
            <span className="device-meter-fill" style={{ width: `${percent}%` }} />
          </div>
          <div className="device-storage-amounts">
            <span>Занято <strong>{gigabytes(usage.used)}</strong> из {gigabytes(usage.total)}</span>
            <span>Свободно <strong>{gigabytes(usage.free)}</strong></span>
          </div>
        </> : <p>{usage === undefined ? "Проверяем хранилище…" : connection === "offline" ? "Хранилище недоступно без связи." : "Разблокируйте iPhone и повторите проверку хранилища."}</p>}
      </div>
      <button type="button" className="device-refresh" title="Обновить хранилище" aria-label="Обновить хранилище" aria-busy={usage === undefined}
        disabled={locked || usage === undefined || connection === "offline"} onClick={() => setRevision(n => n + 1)}>
        <RefreshCw size={15} aria-hidden />
      </button>
    </div>
  );
}
