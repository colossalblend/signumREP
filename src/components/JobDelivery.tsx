import { ArrowRight, Cable, ChevronDown, ListChecks, QrCode, RefreshCw, Smartphone, Wifi, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { command, errorMessage } from "../lib/tauri";
import type { DeviceInfo } from "../types";
import { connectionLabel } from "./DeviceWifiPanel";

export function ActiveJobNotice() {
  const [notice, setNotice] = useState<{ download: boolean }>();
  const navigate = useNavigate();
  useEffect(() => {
    function show(event: Event) { setNotice({ download: (event as CustomEvent).detail === "export" }); }
    window.addEventListener("signum:already-active", show);
    return () => window.removeEventListener("signum:already-active", show);
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(undefined), 6500);
    return () => window.clearTimeout(timer);
  }, [notice]);
  if (!notice) return null;
  return <aside role="status" className="sg-toast sg-enter sg-surface fixed bottom-6 right-6 z-[9999] flex items-start gap-3 p-4">
    <span className="sg-emblem"><ListChecks size={20} aria-hidden /></span>
    <div><h3 className="text-sm font-bold">{notice.download ? "Загрузка уже началась" : "Установка уже началась"}</h3>
      <p className="mt-1 text-xs text-muted">Задача уже в очереди. Следите за её ходом в разделе «Установки».</p>
      <button className="btn-primary mt-3 px-3 py-1.5 text-xs" onClick={() => { setNotice(undefined); navigate("/installs"); }}>К установкам <ArrowRight size={14} /></button>
    </div>
    <button className="sg-dismiss rounded-lg p-2" aria-label="Закрыть уведомление" onClick={() => setNotice(undefined)}><X size={16} /></button>
  </aside>;
}

export function DeviceChoice({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [devices, setDevices] = useState<DeviceInfo[]>([]);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [request, setRequest] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setMessage("");
    void command<DeviceInfo[]>("list_connected_devices").then(list => {
      if (active) setDevices(list);
    }, error => { if (active) { setMessage(errorMessage(error)); setDevices([]); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [request]);
  return <div className="mt-3 text-left">
    <div className="flex items-center gap-2">
      <select aria-label="Устройство установки" className="field min-w-0 flex-1 text-xs" value={value} onChange={event => onChange(event.target.value)}>
        <option value="">Сохранить выбор устройства</option>
        {devices.map(device => <option key={device.udid} value={device.udid}>{device.device_name || "iPhone"} · {connectionLabel(device.connection || "usb")} · …{device.udid.slice(-4)}</option>)}
      </select>
      <button type="button" className="btn-secondary p-2" disabled={loading} aria-label="Обновить список iPhone" onClick={() => { onChange(""); setRequest(n => n + 1); }}><RefreshCw className={loading ? "motion-safe:animate-spin" : ""} size={16} /></button>
    </div>
    {message && <p className="mt-2 text-xs text-muted">{message}</p>}
  </div>;
}

export function JobDelivery({ jobId, onChanged }: { jobId: string; onChanged: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [udid, setUdid] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const guard = useRef(false);
  async function change(method: "usb" | "server" | "wifi") {
    if (guard.current) return;
    guard.current = true;
    setBusy(true);
    try {
      await command("redirect_install", { jobId, method, udid: method === "server" ? null : udid || null });
      setOpen(false);
      setMessage(method === "server" ? "После проверки IPA появится QR-код." : `Способ изменён: ${method === "wifi" ? "Wi-Fi" : "USB или Wi-Fi"}.`);
      await onChanged();
    } catch (e) { setMessage(errorMessage(e)); }
    finally { guard.current = false; setBusy(false); }
  }
  return <div className="queue-delivery mt-3 text-xs">
    <button type="button" className="queue-delivery-toggle" disabled={busy} aria-expanded={open} onClick={() => { setOpen(!open); setMessage(""); setUdid(""); }}>
      <Smartphone size={15} aria-hidden />Изменить способ или iPhone<ChevronDown size={14} aria-hidden />
    </button>
    {open && <div className="sg-enter queue-options">
      <p className="text-muted">Готовый файл сохранится. Способ можно сменить до отправки в iOS.</p>
      <DeviceChoice value={udid} onChange={setUdid} />
      <div className="mt-3 flex flex-wrap gap-2">
        <button className="btn-primary px-3 py-2 text-xs" disabled={busy} onClick={() => void change("usb")}><Cable size={14} /> USB или Wi-Fi</button>
        <button className="btn-secondary px-3 py-2 text-xs" disabled={busy} onClick={() => void change("wifi")}><Wifi size={14} />Только Wi-Fi</button>
        <button className="btn-secondary px-3 py-2 text-xs" disabled={busy} onClick={() => void change("server")}><QrCode size={14} /> Передать IPA по QR</button>
      </div>
    </div>}
    {message && <p role="status" className="mt-2 text-muted">{message}</p>}
  </div>;
}
