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
  const Icon = loading ? LoaderCircle : wifi ? Wifi : usb ? Cable : WifiOff;
  const showWifi = status?.usb && !wifi && status.wifi_sync_enabled !== true;
  const showTrust = !demo && usb;
  let hint = "";
  if (connection === "offline") hint = "Проверьте кабель или сеть и нажмите «Обновить».";
  else if (!wifi && status?.wifi_sync_enabled === true) hint = "Синхронизация по Wi‑Fi включена, но устройство пока не видно в сети.";
  else if (!wifi && status?.wifi_sync_enabled === false) hint = "Синхронизация по Wi‑Fi выключена.";
  else if (!wifi && status?.message) hint = "Не удалось проверить синхронизацию по Wi‑Fi.";

  return (
    <fieldset disabled={locked} className="device-link">
      <legend className="sr-only">Подключение и доверие</legend>
      <div className="device-link-status" aria-live="polite">
        <span className="sg-chip" data-connection={loading ? "loading" : connection}>
          <Icon size={16} aria-hidden />
          {loading ? "Проверяем связь…" : connectionLabel(connection)}
        </span>
        {(hint || error) && <p data-error={!!error}>{error || hint}</p>}
      </div>
      {(showWifi || showTrust) && (
        <div className="device-actions">
          {showWifi && <WifiSyncButton udid={udid} className="btn-secondary text-xs" onDone={(next, text) => {
            setError(next ? "" : text);
            if (next) setStatus(next);
          }} />}
          {showTrust && <button type="button" className="btn-secondary text-xs" onClick={onTrust}>
            <ShieldCheck size={16} aria-hidden />Запросить доверие
          </button>}
        </div>
      )}
    </fieldset>
  );
}
