import { RefreshCw } from "lucide-react";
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

  return (
    <div className="mt-4 flex max-w-xl items-center gap-3 text-xs tabular-nums text-theme">
      <div className="min-w-0 flex-1" role="status">
        {usage ? <>
          <div className="flex flex-wrap justify-between gap-x-4 gap-y-1">
            <span>Занято <strong>{gigabytes(usage.used)}</strong> из {gigabytes(usage.total)} ({Math.round(100 * usage.used / usage.total)}%)</span>
            <span>Свободно {gigabytes(usage.free)}</span>
          </div>
          <div aria-hidden className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-500/30">
            <div className="h-full rounded-full bg-brand-400" style={{ width: `${100 * usage.used / usage.total}%` }} />
          </div>
        </> : usage === undefined ? "Проверяем хранилище…" : connection === "offline" ? "Хранилище недоступно без связи." : "Разблокируйте iPhone и повторите проверку хранилища."}
      </div>
      <button type="button" className="btn-secondary p-2" title="Обновить хранилище" aria-label="Обновить хранилище"
        disabled={locked || usage === undefined || connection === "offline"} onClick={() => setRevision(n => n + 1)}>
        <RefreshCw size={14} />
      </button>
    </div>
  );
}
