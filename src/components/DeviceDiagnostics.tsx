import { Activity, RefreshCw } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { command, errorMessage } from "../lib/tauri";

type Report = {
  windows: boolean;
  service: string;
  driver: string;
  reachable: boolean;
  count: number;
  usb: boolean | null;
  wifi: boolean | null;
  trust: "verified" | "pending" | "unconfirmed" | "tools" | "busy" | "unknown";
};

const services: Record<string, string> = {
  running: "Работает",
  stopped: "Остановлена. Запустите службу и повторите поиск iPhone.",
  missing: "Не найдена. Проверьте установку драйвера Apple в настройках.",
  startpending: "Запускается. Повторите проверку через несколько секунд.",
  paused: "Приостановлена. Возобновите работу в «Службах» Windows.",
};
const drivers: Record<string, string> = {
  ok: "Windows видит USB-устройство Apple без ошибок",
  error: "Windows сообщает об ошибке устройства Apple. Проверьте его в «Диспетчере устройств».",
  absent: "Активный USB-драйвер Apple не обнаружен. Подключите iPhone кабелем для передачи данных.",
};
const trust = {
  verified: "Подтверждено по USB",
  pending: "Разблокируйте iPhone, нажмите «Доверять» и введите код-пароль на телефоне.",
  unconfirmed: "Не удалось подтвердить. Разблокируйте iPhone и повторите проверку перед запросом доверия.",
  tools: "Недоступна утилита idevicepair. Проверьте установку Signum.",
  busy: "Идёт работа с устройством. Повторите после её окончания.",
  unknown: "Для проверки подключите один iPhone по USB или выберите его в списке.",
};

function findings(report: Report): [string, string][] {
  const rows: [string, string][] = [];
  if (report.windows) {
    rows.push(["Apple Mobile Device Service", services[report.service] ?? "Проверьте состояние в «Службах» Windows."],
      ["Драйвер USB", drivers[report.driver] ?? "Не удалось прочитать состояние. Откройте «Диспетчер устройств» Windows."]);
  }
  rows.push(["Связь с Apple (usbmuxd)", report.reachable ? `Служба отвечает. Устройств: ${report.count}` : "Нет ответа. Проверьте службу и повторите поиск."]);
  if (!report.reachable) return rows;
  if (report.usb === null) {
    rows.push(["USB / Wi‑Fi", report.count > 0 ? "Выберите нужный iPhone в списке или оставьте подключённым только его." : "Нет устройств. Подключите iPhone напрямую без USB-концентратора, разблокируйте экран и повторите поиск."]);
  } else {
    rows.push(["USB", report.usb ? "Подключён" : "Кабель не обнаружен. Для настройки доверия нужен USB."],
      ["Wi‑Fi", report.wifi ? "Устройство видно в сети" : "Не видно в сети. Проверьте общую сеть и синхронизацию по Wi‑Fi в карточке iPhone."]);
  }
  rows.push(["Доверие", trust[report.trust]]);
  return rows;
}

export default function DeviceDiagnostics({ udid, locked, onRefresh }: {
  udid: string | null;
  locked: boolean;
  onRefresh: () => void;
}) {
  const [report, setReport] = useState<Report | null>(null);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");

  async function check(startService: boolean) {
    setPending(startService ? "Запускаем службу…" : "Проверяем подключение…");
    setReport(null);
    setError("");
    try {
      setReport(await command<Report>("diagnose_device", { udid, startService }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending("");
    }
  }

  return (
    <section className="panel mt-4 p-4 text-sm text-theme" aria-label="Диагностика подключения">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 font-semibold"><Activity size={16} />Диагностика подключения</h2>
        <button type="button" className="btn-secondary text-xs" disabled={locked || !!pending} onClick={() => void check(false)}>
          {pending || (report || error ? "Проверить ещё раз" : "Проверить подключение")}
        </button>
      </div>
      <div aria-live="polite" aria-busy={!!pending}>
        {error && <p className="mt-3 break-words">{error}</p>}
        {!report && !error && <p className="mt-2 text-xs">{pending || "Служба, USB, Wi‑Fi и доверие. Проверка не сбрасывает сопряжение."}</p>}
        {report && <>
          <dl className="mt-3 divide-y divide-slate-500/25">
            {findings(report).map(([name, value]) => (
              <div key={name} className="grid gap-1 py-2 sm:grid-cols-[12rem_1fr] sm:gap-4">
                <dt className="font-semibold">{name}</dt><dd className="max-w-prose">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-3 flex flex-wrap gap-2">
            {report.windows && report.service === "stopped" && <button type="button" className="btn-primary text-xs" disabled={locked} onClick={() => void check(true)}>Запустить службу Apple</button>}
            {report.windows && (report.service === "missing" || report.driver === "error" || (!report.usb && report.driver === "absent")) && <Link className="btn-secondary text-xs" to="/settings">Настройки драйвера Apple</Link>}
            <button type="button" className="btn-secondary text-xs" disabled={locked} onClick={onRefresh}><RefreshCw size={14} />Повторить поиск iPhone</button>
          </div>
        </>}
      </div>
    </section>
  );
}
