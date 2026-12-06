import { LoaderCircle, ShieldAlert, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { command, errorMessage } from "../lib/tauri";

/**
 * Bonjour от Apple остаётся от полного iTunes/iCloud. Signum он не нужен
 * (iPhone по USB видит служба Apple Mobile Device), а на Windows 11 с
 * «Защитой локальной системы безопасности» Windows блокирует его модуль
 * mdnsNSP.dll и показывает окно «Помощника по совместимости». Блок
 * предлагает удалить Bonjour одной кнопкой или больше не показываться.
 */
type BonjourStatus = {
  installed: boolean;
  files_present: boolean;
  version?: string | null;
  lsa_protection: boolean;
  itunes_installed: boolean;
};

const DISMISS_KEY = "signum.bonjourNotice.dismissed";

export default function BonjourNotice() {
  const [status, setStatus] = useState<BonjourStatus | null>(null);
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(DISMISS_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  useEffect(() => {
    if (dismissed) return;
    let alive = true;
    command<BonjourStatus>("bonjour_status")
      .then(value => { if (alive) setStatus(value); })
      .catch(() => {});
    return () => { alive = false; };
  }, [dismissed]);

  if (dismissed || !status) return null;
  if (!status.installed && !note) return null;

  async function remove() {
    if (busy) return;
    setBusy(true);
    setNote("");
    try {
      const after = await command<BonjourStatus>("uninstall_bonjour");
      setStatus(after);
      setNote(
        after.files_present
          ? "Bonjour удалён. Перезагрузите компьютер — предупреждение Windows пропадёт."
          : "Bonjour удалён. Предупреждение Windows больше не появится.",
      );
    } catch (e) {
      setNote(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function keep() {
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      /* без хранилища просто скрываем до перезапуска */
    }
    setDismissed(true);
  }

  return (
    <div className="mt-3 rounded-xl border border-amber-400/20 bg-amber-400/[0.06] p-4">
      <div className="flex items-start gap-3">
        <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-amber-400/20 bg-amber-400/10 text-amber-300">
          <ShieldAlert size={17} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold text-slate-100">
            Bonjour{status.version ? ` ${status.version}` : ""} — не нужен Signum
          </div>
          <p className="mt-1 text-[11px] leading-5 text-slate-500">
            Его оставил iTunes или iCloud. Если Windows показывает «Загрузка этого модуля в локализованную
            службу безопасности заблокирована… mdnsNSP.dll» — это он: защита LSA не пускает его сетевой
            модуль. Это безвредно, Signum и iPhone по USB работают без Bonjour.
            {status.itunes_installed && " iTunes без него тоже работает, но не найдёт AirPlay и общие медиатеки в сети."}
          </p>
          {note && <p className="mt-2 text-[11px] leading-5 text-slate-300">{note}</p>}
          {status.installed && (
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                className="btn-secondary flex-1"
                disabled={busy}
                onClick={() => void remove()}
              >
                {busy ? <LoaderCircle size={15} className="animate-spin" /> : <Trash2 size={15} />}
                {busy ? "Удаляем…" : "Удалить Bonjour"}
              </button>
              <button type="button" className="btn-secondary flex-1" disabled={busy} onClick={keep}>
                Больше не показывать
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
