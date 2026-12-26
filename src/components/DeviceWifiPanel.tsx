import { Cable, LoaderCircle, ShieldCheck, Wifi, WifiOff } from "lucide-react";
import { useEffect, useState } from "react";
import { command, errorMessage } from "../lib/tauri";
import type { DeviceInfo, WifiStatus } from "../types";
import WifiSyncButton from "./WifiSyncButton";

export function connectionLabel(connection?: string): string {
  switch (connection?.toLowerCase()) {
    case "wifi":
    case "network": return "Wi‑Fi";
    case "both": return "USB + Wi‑Fi";
    case "usb": return "USB";
    case "offline": return "Нет связи";
    default: return "Нет данных";
  }
}

function currentConnection(status: WifiStatus | null, fallback?: string) {
  if (!status || (!status.usb && !status.wifi && status.message)) return fallback?.toLowerCase();
  if (status.usb) return status.wifi ? "both" : "usb";
  return status.wifi ? "wifi" : "offline";
}

export default function DeviceWifiPanel({ device, locked, onTrust, onConnection }: {
  device: DeviceInfo;
  locked: boolean;
  onTrust: () => void;
  onConnection: (udid: string, connection: string) => void;
}) {
  const { udid } = device;
  const demo = udid.startsWith("demo");
  const [status, setStatus] = useState<WifiStatus | null>(null);
  const [loading, setLoading] = useState(!demo);
  const [error, setError] = useState("");

  useEffect(() => {
    if (demo) return;
    let active = true;
    setLoading(true);
    setStatus(null);
    setError("");
    command<WifiStatus>("get_device_wifi_status", { input: { udid } })
      .then(next => { if (active) setStatus(next); })
      .catch(e => { if (active) setError(errorMessage(e)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [demo, device, udid]);

  const connection = currentConnection(status, device.connection);
  useEffect(() => {
    if (status && connection) onConnection(udid, connection);
  }, [connection, onConnection, status, udid]);

  const usb = connection === "usb" || connection === "both";
  const wifi = connection === "wifi" || connection === "network" || connection === "both";
  const Icon = wifi ? Wifi : usb ? Cable : WifiOff;
  let hint = "";
  if (connection === "offline") hint = "Проверьте кабель или сеть и нажмите «Обновить».";
  else if (!wifi && status?.wifi_sync_enabled === true) hint = "Синхронизация по Wi‑Fi включена, но устройство пока не видно в сети.";
  else if (!wifi && status?.wifi_sync_enabled === false) hint = "Синхронизация по Wi‑Fi выключена.";
  else if (!wifi && status?.message) hint = "Не удалось проверить синхронизацию по Wi‑Fi.";

  return (
    <fieldset disabled={locked} className="mt-4 flex min-w-0 flex-wrap items-center gap-3 border-t border-white/10 pt-3">
      <legend className="sr-only">Подключение и доверие</legend>
      <div className="min-w-0 flex-1 basis-40" aria-live="polite">
        <div className="flex items-center gap-2 text-sm font-semibold">
          {loading ? <LoaderCircle size={16} className="motion-safe:animate-spin" /> : <Icon size={16} className="text-brand-300" />}
          {connectionLabel(connection)}
        </div>
        {(hint || error) && <p className="mt-1 break-words text-xs leading-5 text-slate-400">{error || hint}</p>}
      </div>
      {status?.usb && !wifi && status.wifi_sync_enabled !== true && (
        <WifiSyncButton udid={udid} onDone={(next, text) => {
          setError(next ? "" : text);
          if (next) setStatus(next);
        }} />
      )}
      {!demo && usb && (
        <button type="button" className="btn-secondary px-3 py-2 text-xs" onClick={onTrust}>
          <ShieldCheck size={15} />Запросить доверие
        </button>
      )}
    </fieldset>
  );
}
