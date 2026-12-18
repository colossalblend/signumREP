import { ImageOff, LoaderCircle, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { catalogCommand } from "../lib/catalogRequest";
import type { DeviceInfo } from "../types";

const sources = {
  screenshot: "Снимок экрана",
  home: "Обои экрана «Домой»",
  lock: "Обои экрана блокировки",
};
type Preview = [keyof typeof sources, string] | null;

export default function DevicePreview({ device }: { device: DeviceInfo }) {
  const [profile, setProfile] = useState(0);
  useEffect(() => {
    const reset = () => setProfile(current => current + 1);
    window.addEventListener("signum:account-changed", reset);
    return () => window.removeEventListener("signum:account-changed", reset);
  }, []);
  return <CurrentPreview key={`${profile}:${device.udid}`} device={device} />;
}

function CurrentPreview({ device }: { device: DeviceInfo }) {
  const [preview, setPreview] = useState<Preview>(null);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    const timer = window.setTimeout(async () => {
      const result = await catalogCommand<Preview>("device_preview", { udid: device.udid, refresh: revision > 0 }, controller.signal).catch(() => null);
      if (!controller.signal.aborted) {
        setPreview(result);
        setLoading(false);
      }
    }, 0);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [device, revision]);

  const label = loading ? "Загружаем изображение…" : preview
    ? `${sources[preview[0]]}. Нажмите, чтобы обновить.`
    : "Изображение недоступно. Разблокируйте устройство и нажмите, чтобы повторить.";

  return (
    <button
      type="button"
      className="group relative h-[168px] w-[85px] shrink-0 rounded-[18px] border-2 border-zinc-500 bg-zinc-950 p-[3px] text-white shadow-sm enabled:cursor-pointer enabled:hover:border-brand-400 enabled:active:opacity-80 disabled:cursor-wait"
      title={label}
      aria-label={label}
      aria-busy={loading}
      disabled={loading}
      onClick={() => setRevision(value => value + 1)}
    >
      <span className="relative grid h-full w-full place-items-center overflow-hidden rounded-[13px] bg-zinc-900">
        {preview && (
          <img
            className="absolute inset-0 h-full w-full object-cover"
            src={preview[1]}
            alt={sources[preview[0]]}
            draggable={false}
            onError={() => setPreview(null)}
          />
        )}
        {loading ? (
          <LoaderCircle size={20} className="relative rounded-full bg-zinc-900 motion-safe:animate-spin" />
        ) : !preview ? (
          <span className="grid justify-items-center gap-2 text-xs text-zinc-200"><ImageOff size={18} />Повторить</span>
        ) : (
          <span className="relative rounded-full bg-black/75 p-2 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100">
            <RefreshCw size={16} />
          </span>
        )}
      </span>
    </button>
  );
}
