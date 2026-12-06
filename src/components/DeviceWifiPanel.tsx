import { LoaderCircle, Wifi, WifiOff } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { command, errorMessage } from "../lib/tauri";
import type { WifiStatus } from "../types";
import WifiSyncButton from "./WifiSyncButton";

/** Wi-Fi у выбранного iPhone: виден ли по сети и включена ли синхронизация. */
export default function DeviceWifiPanel({ udid }: { udid: string }) {
  const [status, setStatus] = useState<WifiStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setStatus(await command<WifiStatus>("get_device_wifi_status", { input: { udid } }));
    } catch (e) {
      setMessage(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [udid]);

  useEffect(() => {
    setMessage("");
    void load();
  }, [load]);

  const enabled = status?.wifi_sync_enabled === true || status?.wifi === true;
  let text: string;
  if (loading && !status) text = "Проверяем Wi-Fi…";
  else if (status?.wifi) text = "iPhone виден по Wi-Fi — переподпись и установка работают без кабеля в этой сети.";
  else if (enabled) text = "Подключение по Wi-Fi включено. Без кабеля iPhone появится, когда он и компьютер в одной сети Wi-Fi.";
  else if (status?.usb && status.wifi_sync_enabled === false) text = "Подключение по Wi-Fi выключено — без кабеля Signum этот iPhone не увидит, и автопереподпись будет ждать кабель.";
  else if (status?.usb) text = status.message ? `Не удалось узнать, включён ли Wi-Fi: ${status.message.replace(/^[A-Z_]+:\s*/, "")}` : "Не удалось узнать, включён ли Wi-Fi.";
  else text = "Подключите iPhone кабелем, чтобы проверить или включить подключение по Wi-Fi.";

  return (
    <section className="panel mt-5 flex flex-wrap items-center justify-between gap-4 p-5">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span className={`mt-0.5 shrink-0 ${enabled ? "text-emerald-300" : "text-slate-500"}`}>
          {loading ? <LoaderCircle size={18} className="animate-spin" /> : enabled ? <Wifi size={18} /> : <WifiOff size={18} />}
        </span>
        <div className="min-w-0">
          <div className="text-sm font-semibold text-slate-200">Подключение по Wi-Fi</div>
          <p className="mt-1 text-[11px] leading-5 text-slate-500">{text}</p>
          {message && <p className="mt-1 text-[11px] leading-5 text-slate-400">{message}</p>}
        </div>
      </div>
      {status?.usb && status.wifi_sync_enabled !== true && (
        <WifiSyncButton udid={udid} className="btn-secondary shrink-0" onDone={(next, text) => {
          setMessage(text);
          if (next) setStatus(next);
        }} />
      )}
    </section>
  );
}
