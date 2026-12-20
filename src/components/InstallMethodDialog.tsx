import { invoke } from "@tauri-apps/api/core";
import { Cable, Check, LoaderCircle, QrCode, RefreshCw } from "lucide-react";
import { connectionLabel } from "./DeviceWifiPanel";
import { useEffect, useRef, useState } from "react";
import { resolveInstallMethod, setInstallMethodListener, type InstallSource, type InstallMode } from "../lib/installMethod";
import type { DeviceInfo } from "../types";

export default function InstallMethodDialog() {
  const [source, setSource] = useState<InstallSource | null>(null);
  const [devices, setDevices] = useState<DeviceInfo[] | null>(null);
  const [selected, setSelected] = useState("");
  const [mode, setMode] = useState<InstallMode>("normal");
  const request = useRef(0);

  function detectDevices() {
    setDevices(null);
    const id = ++request.current;
    void Promise.all([
      invoke<DeviceInfo[]>("list_connected_devices").catch(() => []),
      invoke<{ selected_device_udid?: string }>("get_settings").then(s => s.selected_device_udid).catch(() => undefined),
    ]).then(([list, preferred]) => {
      if (request.current !== id) return;
      setDevices(list);
      setSelected(preferred ?? "");
    });
  }

  useEffect(() => {
    setInstallMethodListener(setSource);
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

  if (!source) return null;

  const detecting = devices === null;
  const device = devices?.find(d => d.udid === selected) ?? (!selected && devices?.length === 1 ? devices[0] : null);
  const found = !!device;
  const canWait = source !== "signing";
  const recommended = found || canWait ? "usb" : "server";

  function pick(method: "usb" | "server") {
    resolveInstallMethod(method, method === "server" ? "normal" : mode);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6 backdrop-blur-sm">
      <div role="dialog" aria-modal="true" aria-label="Установка на iPhone" className="w-full max-w-md rounded-2xl border border-subtle bg-[var(--surface-dialog)] p-6 text-theme shadow-dialog">
        <div className="text-base font-semibold">Установка на iPhone</div>
        <div className="mt-1 text-xs leading-5 text-muted" role="status">
          {detecting
            ? "Ищем iPhone по USB и Wi-Fi…"
            : found
              ? "iPhone найден — выберите, как установить приложение."
              : source === "catalog" ? "Скачать можно сейчас. Для установки подключите iPhone."
              : canWait ? "Установка начнётся после подключения iPhone." : "Для подписи подключите iPhone."}
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setMode("normal")}
            className={`rounded-xl border px-3 py-2.5 text-xs font-semibold transition ${
              mode === "normal"
                ? "border-brand-400/40 bg-brand-500/10 text-brand-200"
                : "border-white/[0.08] bg-black/10 text-slate-400 hover:border-white/20"
            }`}
          >
            Обычный
          </button>
          <button
            type="button"
            onClick={() => setMode("3u")}
            className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-semibold transition ${
              mode === "3u"
                ? "border-brand-400/40 bg-brand-500/10 text-brand-200"
                : "border-white/[0.08] bg-black/10 text-slate-400 hover:border-white/20"
            }`}
          >
            Новый метод
            <span className="rounded-full bg-amber-400/15 px-1.5 py-px text-[9px] font-bold uppercase text-amber-300">бета</span>
          </button>
        </div>
        <p className="mt-2 text-[11px] leading-4 text-slate-400">
          {mode === "3u"
            ? "3uFPSync (бета): iPhone считает приложение купленным — переустановка каждые 7 дней не нужна. Нужны интернет и серверы 3u; подходят только зашифрованные IPA из App Store."
            : "Обычная установка IPA с текущей подписью."}
        </p>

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
              <span className="text-sm font-semibold text-theme">Передача IPA по Wi-Fi</span>
              {recommended === "server" && !detecting && (
                <span className="ml-auto flex items-center gap-1 rounded-full bg-emerald-400/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                  <Check size={11} /> Кабель не нужен
                </span>
              )}
            </div>
            <div className="mt-1.5 text-[11px] leading-4 text-slate-400">
              QR-код для скачивания в Safari. Приложение при этом не устанавливается.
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
      </div>
    </div>
  );
}
