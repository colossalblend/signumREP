import { useEffect, useState } from "react";
import { gigabytes, storageUsage } from "../lib/deviceInsights";
import { catalogCommand } from "../lib/catalogRequest";

export default function DeviceStorage({ udid, connection }: { udid: string; connection: string }) {
  const [usage, setUsage] = useState<ReturnType<typeof storageUsage>>();
  useEffect(() => {
    const request = new AbortController();
    setUsage(undefined);
    void catalogCommand<{ total: number; free: number } | null>("device_storage", { udid, connection }, request.signal)
      .then(data => setUsage(storageUsage(data)), () => { if (!request.signal.aborted) setUsage(null); });
    return () => request.abort();
  }, [udid, connection]);

  return (
    <div className="mt-4 min-h-8 max-w-xl text-xs tabular-nums text-slate-300" role="status">
      {usage ? <>
        <div className="flex flex-wrap justify-between gap-x-4 gap-y-1">
          <span>Занято <strong className="text-theme">{gigabytes(usage.used)}</strong> из {gigabytes(usage.total)}</span>
          <span>Свободно {gigabytes(usage.free)}</span>
        </div>
        <div aria-hidden className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-500/30">
          <div className="h-full rounded-full bg-brand-400" style={{ width: `${100 * usage.used / usage.total}%` }} />
        </div>
      </> : usage === undefined ? "Проверяем хранилище…" : "Хранилище недоступно. Обновите устройства."}
    </div>
  );
}
