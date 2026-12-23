import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import type { DeviceInfo, DeviceLinks } from "../types";

// Poll only the service's link list. Never launch an installer to check presence.
export function useDeviceLinks(devices: DeviceInfo[] | null, enabled: boolean, refresh: () => void) {
  const previous = useRef<string | undefined>(undefined);
  const [unavailable, setUnavailable] = useState(false);
  const onChange = useRef(refresh);
  onChange.current = refresh;

  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let timer: number;
    async function check() {
      try {
        if (document.hidden) return;
        const links = await invoke<DeviceLinks[]>("device_links");
        if (disposed) return;
        setUnavailable(false);
        const signature = links.map(d => `${d.udid.toLowerCase()}:${d.usb}:${d.wifi}`).sort().join("|");
        const changed = previous.current === undefined
          ? links.length !== devices?.length || links.some(link => !devices?.some(d => d.udid.toLowerCase() === link.udid.toLowerCase()))
          : previous.current !== signature;
        previous.current = signature;
        if (changed) onChange.current();
      } catch {
        // A service error does not mean the phone was unplugged. Rescan on recovery.
        if (!disposed) {
          previous.current = "unavailable";
          setUnavailable(true);
        }
      } finally {
        if (!disposed) timer = window.setTimeout(check, 3000);
      }
    }
    timer = window.setTimeout(check, 2000);
    return () => { disposed = true; window.clearTimeout(timer); };
  }, [devices, enabled]);
  return unavailable ? "Служба связи с iPhone не отвечает. Повторяем поиск автоматически." : "";
}
