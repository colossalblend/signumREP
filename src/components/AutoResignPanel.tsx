import { listen } from "@tauri-apps/api/event";
import {
  AlertTriangle, Cable, CheckCircle2, Clock, Info, LoaderCircle, RefreshCw, ShieldAlert, Trash2, Wifi, WifiOff,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { command, errorMessage } from "../lib/tauri";
import type { AutoResignApp, AutoResignOverview, DeviceLinks, ResignStatus } from "../types";
import ToggleSwitch from "./ToggleSwitch";
import WifiSyncButton from "./WifiSyncButton";

const ruDateTime = (unix: number) =>
  new Date(unix * 1000).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** «через 2 д 5 ч» / «через 40 мин» / «истекла 3 ч назад». */
function countdown(until: number, nowMs: number): { text: string; soon: boolean; expired: boolean } {
  const left = Math.round(until - nowMs / 1000);
  const abs = Math.abs(left);
  const d = Math.floor(abs / 86_400);
  const h = Math.floor((abs % 86_400) / 3600);
  const m = Math.max(1, Math.floor((abs % 3600) / 60));
  const span = d > 0 ? `${d} д ${h} ч` : h > 0 ? `${h} ч ${m} мин` : `${m} мин`;
  if (left <= 0) return { text: `Подпись истекла ${span} назад — приложение не откроется`, soon: true, expired: true };
  return { text: `Подпись истекает через ${span} (${ruDateTime(until)})`, soon: left <= 2 * 86_400, expired: false };
}

function expiryOf(item: AutoResignApp): number | null {
  if (item.expires_unix) return item.expires_unix;
  if (item.team_kind === "free") return item.signed_at + 7 * 86_400;
  return null;
}

function statusLine(item: AutoResignApp): { text: string; tone: "ok" | "warn" | "bad" | "muted" } | null {
  const s: ResignStatus | undefined = item.resign;
  if (item.in_flight) return { text: "Переподписываем — смотрите «Установки»", tone: "muted" };
  if (!s || s.state === "idle") return null;
  const when = s.last_attempt ? ` · ${ruDateTime(s.last_attempt)}` : "";
  const via = s.link === "wifi" ? " по Wi-Fi" : s.link === "usb" ? " по кабелю" : "";
  switch (s.state) {
    case "succeeded":
      return { text: `Переподписано${via}${s.last_success ? ` · ${ruDateTime(s.last_success)}` : ""}${s.automatic ? " автоматически" : ""}`, tone: "ok" };
    case "queued":
    case "running":
      return { text: `В очереди${when}`, tone: "muted" };
    case "needs_auth":
      return { text: `Нужно подтвердить Apple ID${when}. ${s.message ?? ""}`, tone: "bad" };
    case "device_offline":
      return { text: `iPhone не в сети${when} — ждём кабель или Wi-Fi`, tone: "warn" };
    case "limit_reached":
      return { text: `Лимит бесплатного Apple ID${when}. ${s.message ?? ""}`, tone: "bad" };
    case "no_source":
      return { text: "Исходный IPA пропал — выберите файл и подпишите заново", tone: "bad" };
    case "failed":
      return {
        text: `Не получилось${when}: ${s.message ?? "ошибка"}${s.next_attempt ? ` · повтор после ${ruDateTime(s.next_attempt)}` : ""}`,
        tone: "warn",
      };
    default:
      return null;
  }
}

function planLine(item: AutoResignApp, enabled: boolean): string | null {
  if (!item.supported) return "Свой сертификат: срок задаёт профиль, переподпись его не продлит";
  if (!enabled || !item.auto_enabled) return null;
  const v = item.verdict;
  switch (v.kind) {
    case "not_yet": return `Автопереподпись ${ruDateTime(v.due_at)}`;
    case "due": return "Автопереподпись — при следующей проверке";
    case "backoff": return `Следующая попытка ${ruDateTime(v.until)}`;
    case "unknown_expiry": return "Срок подписи неизвестен — автопереподпись не планируется";
    default: return null;
  }
}

function LinkChip({ links }: { links?: DeviceLinks }) {
  if (!links || (!links.usb && !links.wifi)) {
    return <span className="inline-flex items-center gap-1 rounded-md bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-500"><WifiOff size={11} />не в сети</span>;
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-emerald-400/10 px-1.5 py-0.5 text-[10px] text-emerald-200">
      {links.usb ? <Cable size={11} /> : <Wifi size={11} />}
      {links.usb && links.wifi ? "USB + Wi-Fi" : links.usb ? "USB" : "Wi-Fi"}
    </span>
  );
}

export default function AutoResignPanel({ busy = false }: { busy?: boolean }) {
  const navigate = useNavigate();
  const [overview, setOverview] = useState<AutoResignOverview | null>(null);
  const [working, setWorking] = useState("");
  const [message, setMessage] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());

  const load = useCallback(async () => {
    try {
      setOverview(await command<AutoResignOverview>("auto_resign_overview"));
    } catch (e) {
      setMessage(errorMessage(e));
    }
  }, []);

  useEffect(() => {
    const refreshVisible = () => {
      if (document.hidden) return;
      setNowMs(Date.now());
      void load();
    };
    refreshVisible();
    const tick = window.setInterval(() => { if (!document.hidden) setNowMs(Date.now()); }, 30_000);
    const poll = window.setInterval(refreshVisible, 60_000);
    const unlisten = listen("auto-resign-changed", refreshVisible);
    document.addEventListener("visibilitychange", refreshVisible);
    return () => {
      document.removeEventListener("visibilitychange", refreshVisible);
      window.clearInterval(tick);
      window.clearInterval(poll);
      void unlisten.then(off => off());
    };
  }, [load]);

  async function run(key: string, action: () => Promise<unknown>, after?: () => void) {
    if (working) return;
    setWorking(key);
    setMessage("");
    try {
      await action();
      after?.();
      await load();
    } catch (e) {
      setMessage(errorMessage(e));
    } finally {
      setWorking("");
    }
  }

  if (!overview || overview.apps.length === 0) return null;
  const enabled = overview.enabled;
  const linksFor = (udid?: string | null) => overview.devices.find(d => udid && d.udid.toLowerCase() === udid.toLowerCase());
  const needsAuth = overview.apps.filter(a => overview.needs_auth.includes(a.bundle_id));
  const busyFree = overview.free_devices.filter(f => f.apps > 3);

  return (
    <section className="panel mt-8 p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2 font-bold">
            <Clock size={18} className="text-brand-300" />
            Подписано через Signum
          </div>
          <p className="mt-1.5 max-w-2xl text-[11px] leading-5 text-slate-500">
            Подпись бесплатного Apple ID живёт 7 дней. С автопереподписью Signum за сутки до конца сам подпишет
            приложение тем же Apple ID и поставит поверх — данные на iPhone остаются. iPhone нужен по кабелю или в той же
            сети Wi-Fi; Signum должен быть запущен (можно свёрнутым в трей). Проверка — каждые {Math.round(overview.check_interval_secs / 60)} минут.
          </p>
        </div>
        <label className="flex shrink-0 items-center gap-3 rounded-xl border border-white/[0.06] bg-black/10 px-3 py-2">
          <span className="text-xs font-semibold text-slate-200">Автопереподпись</span>
          <ToggleSwitch
            checked={enabled}
            disabled={!!working}
            aria-label="Автопереподпись"
            onChange={checked => void run("global", () => command("set_auto_resign_enabled", { enabled: checked }))}
          />
        </label>
      </div>

      {needsAuth.length > 0 && (
        <div className="mt-4 flex items-start gap-3 rounded-xl border border-rose-400/25 bg-rose-400/[0.07] p-3.5">
          <ShieldAlert size={18} className="mt-0.5 shrink-0 text-rose-300" />
          <div className="min-w-0 text-[11px] leading-5 text-rose-100/90">
            <div className="text-xs font-semibold text-rose-100">Нужно подтвердить Apple ID для переподписи</div>
            Apple попросила код или пароль, а в фоне ввести их некому — сами больше не пробуем, чтобы не слать коды на
            iPhone. Нажмите «Переподписать сейчас» у приложения ниже и введите код. Если Signum просит войти — войдите
            снова на странице «Аккаунт».
          </div>
        </div>
      )}

      {enabled && !overview.launch_at_login && !overview.background_enabled && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-black/10 p-3.5">
          <div className="min-w-0 text-[11px] leading-5 text-slate-400">
            <div className="text-xs font-semibold text-slate-200">Запускать при входе в {navigator.userAgent.includes("Mac") ? "macOS" : navigator.userAgent.includes("Windows") ? "Windows" : "систему"}</div>
            Автопереподпись работает, только пока Signum запущен. С этой настройкой он стартует сам, сразу в трей.
          </div>
          <ToggleSwitch
            checked={overview.launch_at_login}
            disabled={!!working}
            aria-label="Запускать при входе в систему"
            onChange={checked => void run("login", () => command("set_launch_at_login", { enabled: checked }))}
          />
        </div>
      )}
      {enabled && overview.launch_at_login && (
        <div className="mt-3 flex items-center justify-between gap-3 text-[11px] text-slate-500">
          <span>Signum запускается при входе в систему и работает из трея.</span>
          <button type="button" className="text-slate-400 hover:text-white" disabled={!!working}
            onClick={() => void run("login", () => command("set_launch_at_login", { enabled: false }))}>
            Не запускать
          </button>
        </div>
      )}

      <details className="mt-3 rounded-xl border border-white/[0.05] bg-black/10 px-3.5 py-2.5 text-[11px] leading-5 text-slate-500">
        <summary className="flex cursor-pointer items-center gap-1.5 text-slate-400"><Info size={13} />Ограничения бесплатного Apple ID</summary>
        <ul className="mt-2 list-disc space-y-1 pl-4">
          <li>Не больше 3 приложений, подписанных бесплатным Apple ID, одновременно на одном iPhone — четвёртое iOS не поставит.</li>
          <li>Не больше 10 App ID за 7 дней, и каждое расширение внутри приложения — ещё один App ID. «Удалить плагины» при первой подписи бережёт лимит.</li>
          <li>Переподпись того же приложения до конца недели использует тот же App ID — лимит не тратит. Если подпись успела истечь больше недели назад, Apple может завести App ID заново.</li>
          <li>Переподпись идёт тем же Apple ID: в идентификатор приложения на iPhone зашита команда разработчика, с другим Apple ID встала бы вторая копия без данных.</li>
        </ul>
      </details>

      {busyFree.length > 0 && (
        <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-400/20 bg-amber-400/[0.06] p-3 text-[11px] leading-5 text-amber-100/90">
          <AlertTriangle size={15} className="mt-0.5 shrink-0 text-amber-300" />
          <span>
            На iPhone {busyFree.map(f => `…${f.udid.slice(-6)}: ${f.apps}`).join(", ")} действующих приложений с бесплатной
            подписью, а iOS держит не больше 3. Лишние отключите здесь или удалите с телефона.
          </span>
        </div>
      )}

      {overview.devices_error && enabled && (
        <p className="mt-3 text-[11px] text-slate-500">Связь с iPhone проверить не удалось: {overview.devices_error}</p>
      )}

      <div className="mt-4 space-y-2">
        {overview.apps.map(item => {
          const exp = expiryOf(item);
          const left = exp ? countdown(exp, nowMs) : null;
          const status = statusLine(item);
          const plan = planLine(item, enabled);
          const links = linksFor(item.udid);
          const toneClass = status?.tone === "ok" ? "text-emerald-300/90"
            : status?.tone === "bad" ? "text-rose-300"
            : status?.tone === "warn" ? "text-amber-300"
            : "text-slate-500";
          return (
            <div key={item.bundle_id} className="rounded-xl border border-white/[0.06] bg-black/10 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-xs font-semibold text-theme">{item.title || item.bundle_id}</span>
                    {item.udid && <LinkChip links={links} />}
                    {item.team_kind === "free" && <span className="rounded-md bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-500">бесплатный Apple ID</span>}
                  </div>
                  <div className={`mt-0.5 text-[11px] ${left?.soon ? "text-amber-300" : "text-slate-500"}`}>
                    {left?.text ?? "Срок подписи неизвестен"}
                  </div>
                  {plan && <div className="mt-0.5 text-[11px] text-slate-500">{plan}</div>}
                  {status && <div className={`mt-0.5 text-[11px] ${toneClass}`}>
                    {status.tone === "ok" && <CheckCircle2 size={11} className="mr-1 inline" />}{status.text}
                  </div>}
                  {!item.source_available && (
                    <div className="mt-0.5 text-[11px] text-rose-300">Исходного IPA нет — переподписать не из чего</div>
                  )}
                  {item.apple_id && <div className="mt-0.5 truncate text-[10px] text-slate-600">Apple ID: {item.apple_id}</div>}
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {item.supported && (
                    <label className="flex items-center gap-2 text-[11px] text-slate-400" title={enabled ? "" : "Сначала включите автопереподпись сверху"}>
                      Авто
                      <ToggleSwitch
                        checked={item.auto_enabled}
                        disabled={!!working}
                        aria-label={`Автопереподпись ${item.title}`}
                        onChange={checked => void run(`toggle:${item.bundle_id}`, () =>
                          command("set_app_auto_resign", { input: { bundleId: item.bundle_id, enabled: checked } }))}
                      />
                    </label>
                  )}
                  <button
                    type="button"
                    className="btn-secondary px-2.5 py-1.5 text-[11px]"
                    disabled={!!working || busy || item.in_flight || !item.source_available}
                    onClick={() => void run(`now:${item.bundle_id}`, () =>
                      command<string>("resign_now", { input: { bundleId: item.bundle_id } }), () => navigate("/installs"))}
                  >
                    {working === `now:${item.bundle_id}` ? <LoaderCircle size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                    Переподписать сейчас
                  </button>
                  <button
                    type="button"
                    className="rounded-lg p-1.5 text-slate-600 hover:bg-white/5 hover:text-slate-300"
                    title="Убрать из списка"
                    disabled={!!working}
                    onClick={() => {
                      if (!window.confirm(`Убрать «${item.title || item.bundle_id}» из списка? Приложение на iPhone останется, но Signum перестанет его продлевать.`)) return;
                      void run(`forget:${item.bundle_id}`, () => command("forget_signed_app", { input: { bundleId: item.bundle_id } }));
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
              {enabled && item.auto_enabled && item.supported && item.udid && links?.usb && !links.wifi && (
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.05] pt-2.5 text-[11px] text-slate-500">
                  <span>Сейчас iPhone на кабеле. Чтобы переподпись шла и без кабеля, включите подключение по Wi-Fi.</span>
                  <WifiSyncButton udid={item.udid} onDone={(_, text) => { setMessage(text); void load(); }} />
                </div>
              )}
            </div>
          );
        })}
      </div>
      {message && <p className="mt-3 rounded-xl border border-white/[0.06] bg-white/[0.03] p-3 text-xs text-slate-400">{message}</p>}
      {overview.last_check && enabled && (
        <p className="mt-3 text-[10px] text-slate-600">
          Последняя проверка {ruDateTime(overview.last_check)}{overview.next_check ? ` · следующая ${ruDateTime(overview.next_check)}` : ""}
        </p>
      )}
    </section>
  );
}
