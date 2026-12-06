import { listen } from "@tauri-apps/api/event";
import { ShieldAlert, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { command } from "../lib/tauri";
import type { AutoResignOverview } from "../types";

/**
 * Баннер «Нужно подтвердить Apple ID для переподписи» на любой странице:
 * фоновая переподпись упёрлась в код 2FA или пароль и сама больше не пробует.
 */
export default function AutoResignBanner() {
  const [titles, setTitles] = useState<string[]>([]);
  const [dismissed, setDismissed] = useState("");
  const navigate = useNavigate();
  const location = useLocation();

  const load = useCallback(async () => {
    try {
      const overview = await command<AutoResignOverview>("auto_resign_overview");
      setTitles(overview.apps
        .filter(app => overview.needs_auth.includes(app.bundle_id))
        .map(app => app.title || app.bundle_id));
    } catch {
      // Баннер необязателен: без ответа просто не показываем.
    }
  }, []);

  useEffect(() => {
    void load();
    const offs = [
      listen("auto-resign-changed", () => void load()),
      listen("auto-resign-needs-auth", () => { setDismissed(""); void load(); }),
    ];
    return () => { void Promise.all(offs).then(handles => handles.forEach(off => off())); };
  }, [load]);

  const key = titles.join("|");
  // На странице подписи то же сообщение показывает сам список.
  if (!titles.length || dismissed === key || location.pathname.includes("ipa-signing")) return null;

  return (
    <div className="relative z-40 border-b border-white/[0.06] bg-[#0a1020]/95 px-4 py-3 backdrop-blur-xl">
      <div className="flex items-center justify-between gap-4 rounded-xl border border-rose-400/25 bg-rose-500/10 px-4 py-3">
        <div className="flex min-w-0 items-start gap-3">
          <ShieldAlert size={16} className="mt-0.5 shrink-0 text-rose-300" />
          <div className="min-w-0">
            <div className="text-sm font-semibold text-white">Нужно подтвердить Apple ID для переподписи</div>
            <div className="mt-0.5 truncate text-xs text-slate-400">
              {titles.join(", ")}: Apple просит код или пароль. Нажмите «Переподписать сейчас» и введите код.
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button className="btn-primary px-3 py-2 text-xs" onClick={() => navigate("/ipa-signing")}>Открыть</button>
          <button onClick={() => setDismissed(key)} className="rounded-lg p-2 text-slate-500 transition hover:bg-white/5 hover:text-white" aria-label="Скрыть">
            <X size={15} />
          </button>
        </div>
      </div>
    </div>
  );
}
