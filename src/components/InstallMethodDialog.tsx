import { invoke } from "@tauri-apps/api/core";
import { Cable, Check, LoaderCircle, QrCode, RefreshCw } from "lucide-react";
import { connectionLabel } from "./DeviceWifiPanel";
import { useEffect, useRef, useState } from "react";
import { resolveInstallMethod, setInstallMethodListener, type InstallSource } from "../lib/installMethod";
import type { DeviceInfo } from "../types";
import { useDeviceLinks } from "../lib/useDeviceLinks";
import { errorMessage } from "../lib/tauri";
import { StoreCode } from "./DeliveryGuide";

export default function InstallMethodDialog() {
  const [source, setSource] = useState<InstallSource | null>(null);
  const [storeId, setStoreId] = useState<string>();
  const [showStore, setShowStore] = useState(false);
  const [devices, setDevices] = useState<DeviceInfo[] | null>(null);
  const [selected, setSelected] = useState("");
  const [discoveryError, setDiscoveryError] = useState("");
  const request = useRef(0);

  function detectDevices() {
    setDevices(null);
    setDiscoveryError("");
    const id = ++request.current;
    void Promise.all([
      invoke<DeviceInfo[]>("list_connected_devices").catch(error => {
        if (request.current === id) setDiscoveryError(errorMessage(error));
        return [];
      }),
      invoke<{ selected_device_udid?: string }>("get_settings").then(s => s.selected_device_udid).catch(() => undefined),
    ]).then(([list, preferred]) => {
      if (request.current !== id) return;
      setDevices(list);
      setSelected(preferred ?? "");
    });
  }

  useEffect(() => {
    setInstallMethodListener((next, id) => { setSource(next); setStoreId(id); setShowStore(false); });
    return () => setInstallMethodListener(null);
  }, []);

  useEffect(() => {
    if (!source) {
      setDevices(null);
      return;
    }
    detectDevices();
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === "Escape") resolveInstallMethod(null);
    };
    window.addEventListener("keydown", dismiss);
    return () => { ++request.current; window.removeEventListener("keydown", dismiss); };
  }, [source]);

  const linkWarning = useDeviceLinks(devices, !!source && !showStore && devices !== null, detectDevices);
  if (!source) return null;

  const detecting = devices === null;
  const device = devices?.find(d => d.udid.toLowerCase() === selected.toLowerCase()) ?? (!selected && devices?.length === 1 ? devices[0] : null);
  const found = !!device && !linkWarning;
  const canWait = source !== "signing";
  const recommended = found || canWait ? "usb" : "server";

  function pick(method: "usb" | "server") {
    resolveInstallMethod(method);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6 backdrop-blur-sm">
      <div role="dialog" aria-modal="true" aria-label="Установка на iPhone" className="signum-enter max-h-full w-full max-w-md overflow-y-auto rounded-2xl border border-subtle bg-[var(--surface-dialog)] p-6 text-theme shadow-dialog">
        {showStore && storeId ? <StoreCode id={storeId} back={() => setShowStore(false)} close={() => resolveInstallMethod("store")} /> : <>
        <div className="text-base font-semibold">Установка на iPhone</div>
        <div className="mt-1 text-xs leading-5 text-muted" role="status">
          {detecting
            ? "Ищем iPhone по USB и Wi-Fi…"
            : discoveryError || linkWarning || (found
              ? "iPhone найден — выберите, как установить приложение."
              : devices?.length ? "Выберите нужный iPhone в разделе «Устройства» или подключите ранее выбранный."
              : source === "catalog" ? "Скачать можно сейчас. Для установки подключите iPhone."
              : canWait ? "Установка начнётся после подключения iPhone." : "Для подписи подключите iPhone.")}
        </div>

        <div className="mt-4 grid gap-2">
          <button
            type="button"
            onClick={() => pick("usb")}
            disabled={!canWait && !found}
            className={`w-full rounded-xl border p-4 text-left transition ${
              !canWait && !found
                ? "cursor-not-allowed border-white/[0.06] bg-black/5 opacity-45"
                : recommended === "usb"
                ? "border-brand-400/40 bg-brand-500/10"
                : "border-white/[0.08] bg-black/10 hover:border-white/20"
            }`}
          >
            <div className="flex items-center gap-2">
              <Cable size={16} className="text-brand-300" />
              <span className="text-sm font-semibold text-theme">Установка по USB или Wi-Fi</span>
              {recommended === "usb" && !detecting && found && (
                <span className="ml-auto flex items-center gap-1 rounded-full bg-emerald-400/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                  <Check size={11} /> iPhone найден
                </span>
              )}
            </div>
            <div className="mt-1.5 flex items-center gap-1.5 text-[11px] leading-4 text-slate-400">
              {detecting ? (
                <LoaderCircle size={11} className="animate-spin" />
              ) : found ? (
                <>
                  {device?.device_name || "iPhone"}
                  {device?.connection ? ` · ${connectionLabel(device.connection)}` : ""}
                </>
              ) : (
                canWait ? selected ? "Дождаться выбранного iPhone" : "Установить после подключения" : "Подключите iPhone"
              )}
            </div>
          </button>

          {storeId && <button type="button" className="rounded-xl border border-brand-400/30 bg-brand-500/5 p-4 text-left transition hover:bg-brand-500/10" onClick={() => setShowStore(true)}>
            <span className="flex items-center gap-2 text-sm font-semibold text-theme"><QrCode size={16} className="text-brand-400" /> Установить по QR из App Store</span>
            <span className="mt-1 block text-xs leading-5 text-muted">Без кабеля. Если приложение доступно, iPhone предложит актуальную версию.</span>
          </button>}
          <button
            type="button"
            onClick={() => pick("server")}
            className={`w-full rounded-xl border p-4 text-left transition ${
              recommended === "server"
                ? "border-brand-400/40 bg-brand-500/10"
                : "border-white/[0.08] bg-black/10 hover:border-white/20"
            }`}
          >
            <div className="flex items-center gap-2">
              <QrCode size={16} className="text-brand-300" />
              <span className="text-sm font-semibold text-theme">Передать IPA по QR</span>
              {recommended === "server" && !detecting && (
                <span className="ml-auto flex items-center gap-1 rounded-full bg-emerald-400/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                  <Check size={11} /> Кабель не нужен
                </span>
              )}
            </div>
            <div className="mt-1.5 text-[11px] leading-4 text-slate-400">
              Safari сохранит файл в «Загрузки». Установить этот IPA можно из Signum по USB или через настроенную синхронизацию Wi-Fi.
            </div>
          </button>
        </div>

        <button
          type="button"
          disabled={detecting}
          onClick={detectDevices}
          className="mx-auto mt-3 flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs text-muted transition hover:text-theme disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RefreshCw size={13} className={detecting ? "animate-spin" : ""} />
          {detecting ? "Ищем iPhone…" : "Повторить поиск"}
        </button>

        <button
          type="button"
          className="mt-4 w-full rounded-lg py-2 text-xs text-slate-500 transition hover:text-slate-300"
          onClick={() => resolveInstallMethod(null)}
        >
          Отмена
        </button>
        </>}
      </div>
    </div>
  );
}
