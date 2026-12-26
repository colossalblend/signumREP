import { Activity, Cable, CheckCircle2, Info, LoaderCircle, MonitorSmartphone, Play, RefreshCw, Search, Settings, Settings2, ShieldCheck, Smartphone, TriangleAlert, Wifi, Wrench, XCircle } from "lucide-react";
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

const markers = { ok: CheckCircle2, info: Info, warn: TriangleAlert, error: XCircle };
type Finding = { name: string; icon: typeof Activity; state: keyof typeof markers; value: string };

function findings(report: Report): Finding[] {
  const rows: Finding[] = [];
  if (report.windows) {
    rows.push({
      name: "Apple Mobile Device Service", icon: Settings,
      state: report.service === "running" ? "ok" : report.service === "missing" || report.service === "stopped" ? "error" : "warn",
      value: services[report.service] ?? "Проверьте состояние в «Службах» Windows.",
    }, {
      name: "Драйвер USB", icon: Wrench,
      state: report.driver === "ok" ? "ok" : report.driver === "error" ? "error" : "info",
      value: drivers[report.driver] ?? "Не удалось прочитать состояние. Откройте «Диспетчер устройств» Windows.",
    });
  }
  rows.push({
    name: "Связь с Apple (usbmuxd)", icon: MonitorSmartphone, state: report.reachable ? "ok" : "error",
    value: report.reachable ? `Служба отвечает. Устройств: ${report.count}` : "Нет ответа. Проверьте службу и повторите поиск.",
  });
  if (!report.reachable) return rows;
  if (report.usb === null) {
    rows.push({
      name: "USB / Wi‑Fi", icon: Smartphone, state: report.count > 0 ? "info" : "warn",
      value: report.count > 0 ? "Выберите нужный iPhone в списке или оставьте подключённым только его." : "Нет устройств. Подключите iPhone напрямую без USB-концентратора, разблокируйте экран и повторите поиск.",
    });
  } else {
    rows.push({
      name: "USB", icon: Cable, state: report.usb ? "ok" : "info",
      value: report.usb ? "Подключён" : "Кабель не обнаружен. Для настройки доверия нужен USB.",
    }, {
      name: "Wi‑Fi", icon: Wifi, state: report.wifi ? "ok" : "info",
      value: report.wifi ? "Устройство видно в сети" : "Не видно в сети. Проверьте общую сеть и синхронизацию по Wi‑Fi в карточке iPhone.",
    });
  }
  rows.push({
    name: "Доверие", icon: ShieldCheck, value: trust[report.trust],
    state: report.trust === "verified" ? "ok" : report.trust === "tools" ? "error"
      : report.trust === "pending" || report.trust === "unconfirmed" ? "warn" : "info",
  });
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

  const ActionIcon = pending ? LoaderCircle : report || error ? RefreshCw : Search;
  return (
    <section className="sg-surface sg-enter device-diagnostics mt-4" aria-labelledby="device-diagnostics-title">
      <div className="device-diagnostics-heading">
        <div className="device-diagnostics-intro">
          <span className="sg-emblem"><Activity size={20} aria-hidden /></span>
          <div>
            <h2 id="device-diagnostics-title">Диагностика подключения</h2>
            <p>Служба, USB, Wi‑Fi и доверие. Проверка не сбрасывает сопряжение.</p>
          </div>
        </div>
        <button type="button" className="btn-secondary text-xs" aria-busy={!!pending} disabled={locked || !!pending} onClick={() => void check(false)}>
          <ActionIcon size={16} aria-hidden />
          {pending || (report || error ? "Проверить ещё раз" : "Проверить подключение")}
        </button>
      </div>
      <div role="status" className="sr-only">{pending}</div>
      {error && <p role="alert" className="sg-note sg-enter mt-4"><TriangleAlert size={18} aria-hidden />{error}</p>}
      <div aria-live="polite" aria-busy={!!pending}>
        {report && <>
          <dl className="device-findings">
            {findings(report).map(({ name, icon: Icon, state, value }, index) => {
              const Marker = markers[state];
              return (
                <div key={name} className="sg-enter" style={{ animationDelay: `${index * 32}ms` }}>
                  <dt><Icon size={16} aria-hidden />{name}</dt>
                  <dd><Marker size={16} aria-hidden data-state={state} />{value}</dd>
                </div>
              );
            })}
          </dl>
          <div className="device-actions sg-enter">
            {report.windows && report.service === "stopped" && <button type="button" className="btn-primary text-xs" disabled={locked} onClick={() => void check(true)}><Play size={16} aria-hidden />Запустить службу Apple</button>}
            {report.windows && (report.service === "missing" || report.driver === "error" || (!report.usb && report.driver === "absent")) && <Link className="btn-secondary text-xs" to="/settings"><Settings2 size={16} aria-hidden />Настройки драйвера Apple</Link>}
            <button type="button" className="btn-secondary text-xs" disabled={locked} onClick={onRefresh}><RefreshCw size={16} aria-hidden />Повторить поиск iPhone</button>
          </div>
        </>}
      </div>
    </section>
  );
}
