import { listen } from "@tauri-apps/api/event";
import { JobDelivery } from "../components/JobDelivery";
import { ArrowDown, ArrowUp, CheckCircle2, CircleDashed, Copy, Download, LoaderCircle, Pause, Play, RefreshCw, RotateCcw, Trash2, X, XCircle } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { takeNoticeJob } from "../components/NotificationCenter";
import { useTabTransition } from "../lib/cardMotion";
import { catalogCommand } from "../lib/catalogRequest";
import ActivationModal from "../components/ActivationModal";
import PageHeader from "../components/PageHeader";
import { Skeleton } from "../components/Skeleton";
import { hydrateActivation, takePendingPostInstallActivation } from "../lib/activation";
import { formatBytes } from "../lib/appData";
import { command, errorMessage } from "../lib/tauri";
import { tourInstallJob, useTourDemo, useTourSignal } from "../lib/tourStore";
import BulkUpdates from "../components/BulkUpdates";
import type { ActionHistoryEntry, AppActivation, AppUpdateFoundEvent, InstallJob, ProgressEvent } from "../types";

/** Phases the walkthrough plays back so the progress bar is not a still image. */
const TOUR_FRAMES: Array<[number, InstallJob["phase"]]> = [
  [18, "download"],
  [46, "download"],
  [68, "sign"],
  [88, "install"],
];

function statusLabel(job: InstallJob): string {
  if (job.kind === "open_exports" && job.status === "done") return "Папка открыта";
  if (job.phase === "shared" && job.status === "done") return "IPA передан";
  if (job.status === "done" && job.version_unconfirmed) return "Версия не подтверждена";
  if (job.phase === "shared" && job.status === "running") return "Передача по QR";
  const exportJob = job.kind === "export";
  if (job.status === "running") {
    if (job.phase === "preparing" || job.phase === "purchase" || job.phase === "resolve") return "Подготовка";
    if (job.phase === "region") return "Регион Apple ID";
    if (job.phase === "export") return "Экспорт";
    if (job.phase === "waiting_device") return "Ожидание подключения iPhone";
    if (job.phase === "verifying") return "Проверка IPA";
    if (job.phase === "download") return job.paused ? "На паузе" : "Загрузка";
    if (job.phase === "auth" || job.phase === "cert" || job.phase === "sign") return "Подпись";
    if (job.phase === "install") return sendingIpa(job) ? "Передача на iPhone" : "Установка";
    if (job.phase === "device") return "Устройство";
    if (job.phase === "backup_data") return "Копия данных";
    if (job.phase === "restore_data") return "Возврат данных";
    if (exportJob) return "Загрузка";
  }
  const labels: Record<InstallJob["status"], string> = exportJob
    ? { queued: "В очереди", running: "Загрузка", done: "Сохранено", failed: "Ошибка", cancelled: "Отменено" }
    : { queued: "В очереди", running: "Выполняется", done: "Установлено", failed: "Ошибка", cancelled: "Отменено" };
  return labels[job.status];
}

function historyStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    queued: "В очереди",
    running: "Выполняется",
    done: "Готово",
    shared: "IPA передан",
    failed: "Ошибка",
    cancelled: "Отменено",
  };
  return labels[status] ?? status;
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function sendingIpa(job: InstallJob) {
  return job.phase === "install" && /^(USB|Wi-Fi) · Передаём IPA/.test(job.message);
}

type QueueJob = InstallJob & { stages?: string[]; transferSummary?: string };

function withStages(job: InstallJob, previous?: QueueJob): QueueJob {
  if (job.status === "queued" || job.kind === "open_exports") return job;
  const reset = job.status === "running" && previous?.status !== "running";
  const stages = reset ? [] : previous?.stages ?? [];
  const stage = job.status === "failed" && previous?.phase === job.phase && stages.length ? stages[stages.length - 1]
    : job.status === "failed" ? statusLabel({ ...job, status: "running", paused: false })
    : job.status === "running" && job.paused ? "Загрузка" : statusLabel(job);
  const next = stages[stages.length - 1] === stage ? stages : [...stages.slice(-4), stage];
  const summary = job.phase === "install" && job.status === "running"
    ? job.message.match(/ · (Передано [\d,]+ МБ(?: · средняя скорость ≈ [\d,]+ МБ\/с)?)$/)?.[1] : undefined;
  const transferSummary = summary ?? (reset || sendingIpa(job) || job.phase === "waiting_device" ? undefined : previous?.transferSummary);
  return { ...job, stages: next, transferSummary };
}

function applyProgress(job: QueueJob, { job_id, ...progress }: ProgressEvent): QueueJob {
  return withStages({ ...job, ...progress, error: progress.error, error_hint: progress.error_hint }, job);
}

function JobStages({ job }: { job: QueueJob }) {
  if (!job.stages?.length || job.status === "cancelled" || job.status === "done") return null;
  const steps = job.stages;
  const failed = job.status === "failed";
  return <ol aria-label="Этапы задания" className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
    {steps.map((step, index) => {
      const current = index === steps.length - 1;
      return <li key={index} aria-current={current ? "step" : undefined} className={`flex items-center gap-2 ${!current ? "text-muted" : failed ? "font-semibold text-rose-700 dark:text-rose-400" : "font-semibold text-theme"}`}>
        {index > 0 && <span aria-hidden>→</span>}
        {current && failed ? `Ошибка: ${step}` : step}
      </li>;
    })}
    {!failed && job.kind === "export" && job.phase !== "export" && job.phase !== "shared" && <li className="text-muted">→ Экспорт</li>}
  </ol>;
}

export default function Installs() {
  const navigate = useNavigate();
  const [jobs, setJobs] = useState<QueueJob[]>([]);
  const { key: locationKey } = useLocation();
  const [noticeJob, setNoticeJob] = useState<string>();
  // До первого ответа очереди показываем заглушку, а не «Очередь пуста».
  const [jobsLoaded, setJobsLoaded] = useState(false);
  const jobsRef = useRef<QueueJob[]>([]);
  const pendingSnapshot = useRef<Map<string, ProgressEvent> | null>(null);
  jobsRef.current = jobs;
  const [history, setHistory] = useState<ActionHistoryEntry[]>([]);
  const [queuePaused, setQueuePaused] = useState(false);
  const [queueBusy, setQueueBusy] = useState(false);
  const [queueError, setQueueError] = useState("");
  const [activation, setActivation] = useState<{ appTitle: string; data: AppActivation } | null>(null);
  const shownJobIds = useRef(new Set<string>());

  const tryShowPostInstallActivation = useCallback((jobId: string, job?: InstallJob) => {
    if (shownJobIds.current.has(jobId)) return;
    if (job && (job.kind === "export" || job.phase === "shared")) return;
    const pending = takePendingPostInstallActivation(jobId);
    if (!pending) return;
    shownJobIds.current.add(jobId);
                                                                         
    void hydrateActivation(pending.activation, true)
      .then(data => setActivation({ appTitle: pending.appTitle, data }))
      .catch(() => setActivation({ appTitle: pending.appTitle, data: pending.activation }));
  }, []);

  const loadJobs = useCallback(() => {
    const updates = new Map<string, ProgressEvent>();
    pendingSnapshot.current = updates;
    return command<InstallJob[]>("list_install_jobs").then(next => {
      // Поздний ответ опроса не должен возвращать уже запущенную задачу в очередь.
      if (pendingSnapshot.current !== updates) return;
      const previous = new Map(jobsRef.current.map(job => [job.id, job]));
      next = next.map(job => {
        const progress = updates.get(job.id);
        const snapshot = withStages(job, previous.get(job.id));
        return progress ? applyProgress(snapshot, progress) : snapshot;
      });
      // Опрос идёт каждые 3 с: не перерисовываем список, если ничего не поменялось.
      setJobs(current => sameJson(current, next) ? current : next);
      for (const job of next) {
        if (job.status === "done" && !job.version_unconfirmed) tryShowPostInstallActivation(job.id, job);
      }
    }).catch(() => undefined).finally(() => {
      if (pendingSnapshot.current === updates) {
        pendingSnapshot.current = null;
        setJobsLoaded(true);
      }
    });
  }, [tryShowPostInstallActivation]);

  const load = useCallback(() => Promise.all([
    loadJobs(),
    command<ActionHistoryEntry[]>("list_action_history")
      .then(next => setHistory(current => sameJson(current, next) ? current : next)).catch(() => undefined),
    command<{ paused: boolean }>("get_install_queue_status").then(status => setQueuePaused(status.paused)).catch(() => undefined),
  ]), [loadJobs]);

  useEffect(() => {
    let disposed = false;
    // В свёрнутом/скрытом окне не опрашиваем; при возврате — сразу обновляем.
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, 3000);
    const onVisible = () => { if (!document.hidden) void load(); };
    document.addEventListener("visibilitychange", onVisible);
    const unlisten = listen<ProgressEvent>("install-progress", ({ payload }) => {
      if (disposed || document.hidden) return; // onVisible fetches the latest snapshot once.
      // Новая задача — перечитываем список. Вызов вынесен из функции-апдейтера:
      // в StrictMode React вызывает её дважды, и запрос уходил бы два раза.
      if (!payload?.job_id || !jobsRef.current.some(j => j.id === payload.job_id)) {
        void loadJobs();
        return;
      }
      pendingSnapshot.current?.set(payload.job_id, payload);
      setJobs(current => current.map(job => job.id === payload.job_id ? applyProgress(job, payload) : job));
      if (payload.status === "done" && payload.phase !== "shared" && !payload.version_unconfirmed) {
        tryShowPostInstallActivation(payload.job_id);
      }
    });
    // Сначала подписываемся, затем получаем снимок: иначе пропускаем старт до следующего опроса.
    const initialLoad = () => { if (!disposed) void load(); };
    void unlisten.then(initialLoad, initialLoad);
    return () => {
      disposed = true;
      pendingSnapshot.current = null;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      void unlisten.then(fn => fn(), () => undefined);
    };
  }, [load, loadJobs, tryShowPostInstallActivation]);

  const tourDemo = useTourDemo();
  const tourSignal = useTourSignal();
  const [tourJob, setTourJob] = useState<InstallJob | null>(null);

  useEffect(() => {
    if (!tourDemo) {
      setTourJob(null);
      return;
    }
    if (tourSignal.name === "job-done") {
      setTourJob({ ...tourInstallJob, status: "done", phase: "install", percent: 100 });
      return;
    }
    if (tourSignal.name !== "job-run") return;
    setTourJob({ ...tourInstallJob, percent: 0 });
    let cancelled = false;
    const timers: number[] = [];
    TOUR_FRAMES.forEach(([percent, phase], i) => {
      timers.push(window.setTimeout(() => {
        if (!cancelled) setTourJob({ ...tourInstallJob, phase, percent });
      }, 480 * (i + 1)));
    });
    timers.push(window.setTimeout(() => {
      if (!cancelled) setTourJob({ ...tourInstallJob, status: "done", phase: "install", percent: 100 });
    }, 480 * (TOUR_FRAMES.length + 1)));
    return () => {
      cancelled = true;
      timers.forEach(window.clearTimeout);
    };
  }, [tourDemo, tourSignal]);

  const [updates, setUpdates] = useState<AppUpdateFoundEvent[]>([]);
  const [updatesBusy, setUpdatesBusy] = useState(false);
  const [updatesError, setUpdatesError] = useState("");
  const [jobFilter, setJobFilter] = useState<"all" | "active" | "failed" | "done">("all");
  const [compact, setCompact] = useState(() => {
    try { return localStorage.getItem("signum.queue.compact") === "1"; } catch { return false; }
  });
  const resultsRef = useTabTransition(jobFilter);
  useEffect(() => {
    const target = takeNoticeJob();
    if (!target) return;
    setJobFilter("all");
    setNoticeJob(target);
  }, [locationKey]);

  useEffect(() => {
    if (!noticeJob || !jobsLoaded || jobFilter !== "all") return;
    const row = document.getElementById(`install-job-${noticeJob}`);
    if (row) {
      row.focus({ preventScroll: true });
      row.scrollIntoView({ block: "center" });
    } else {
      setQueueError("Задания больше нет в очереди. Проверьте историю ниже.");
    }
    setNoticeJob(undefined);
  }, [noticeJob, jobsLoaded, jobFilter]);
  const updatesRequest = useRef<AbortController | null>(null);

  const loadUpdates = useCallback(async () => {
    updatesRequest.current?.abort();
    const request = new AbortController();
    updatesRequest.current = request;
    setUpdatesBusy(true);
    setUpdatesError("");
    try {
      setUpdates(await catalogCommand<AppUpdateFoundEvent[]>("list_app_updates", {}, request.signal));
    } catch (e) {
      if (request.signal.aborted) return;
      setUpdatesError(errorMessage(e));
      setUpdates([]);
    } finally {
      if (!request.signal.aborted) setUpdatesBusy(false);
    }
  }, []);

  useEffect(() => {
    void loadUpdates();
    return () => updatesRequest.current?.abort();
  }, [loadUpdates]);

  // Стабильный колбэк для memo-строк заданий: прогресс одного задания не должен
  // перерисовывать весь список.
  const reloadJobs = useCallback(async () => { await load(); }, [load]);
  const shownJobs = useMemo(() => (tourJob ? [tourJob, ...jobs] : jobs), [jobs, tourJob]);
  const queuedCount = jobs.filter(job => job.status === "queued").length;
  const filteredJobs = useMemo(() => shownJobs.filter(job => {
    if (jobFilter === "active") return job.status === "queued" || job.status === "running";
    if (jobFilter === "failed") return job.status === "failed";
    if (jobFilter === "done") return job.status === "done" || job.status === "cancelled";
    return true;
  }), [jobFilter, shownJobs]);
  const active = useMemo(
    () => shownJobs.filter(j => j.status === "running" || j.status === "queued").length,
    [shownJobs],
  );

  async function manageQueue(name: string, args?: Record<string, unknown>) {
    setQueueBusy(true); setQueueError("");
    try {
      const result = await command<unknown>(name, args);
      if (name === "retry_failed_install_jobs" && Array.isArray(result) && result.length) setQueueError(result.join("\n"));
      await load();
    } catch (error) { setQueueError(errorMessage(error)); }
    finally { setQueueBusy(false); }
  }

  return <div className="mx-auto max-w-6xl p-7 lg:p-9">
    <PageHeader
      title="Установки"
      subtitle={active
        ? `Активные задачи · ${active}`
        : updates.length > 0
          ? `${updates.length} приложений на iPhone можно обновить`
          : "Очередь загрузок и установок"}
      actions={
        <div className="flex flex-wrap gap-2">
          <button className="btn-secondary" disabled={queueBusy} onClick={() => void manageQueue("set_install_queue_paused", { paused: !queuePaused })}>
            {queuePaused ? <Play size={15} /> : <Pause size={15} />}{queuePaused ? "Продолжить очередь" : "Пауза после текущей"}
          </button>
          {jobs.some(job => job.status === "failed" && job.retryable) && <button className="btn-secondary" disabled={queueBusy} onClick={() => void manageQueue("retry_failed_install_jobs")}><RotateCcw size={15} />Повторить все ошибки</button>}
          {queuedCount > 0 && <button className="btn-secondary" disabled={queueBusy} onClick={() => void manageQueue("cancel_pending_install_jobs")}><X size={15} />Отменить ожидающие</button>}
          <button className="btn-secondary" onClick={() => { void load(); void loadUpdates(); }}>
            <RefreshCw size={15} />Обновить
          </button>
        </div>
      }
    />

    {queuePaused && <p role="status" className="panel mt-5 p-4 text-sm text-amber-200">Очередь на паузе. Текущая операция завершится, остальные будут ждать нажатия «Продолжить очередь».</p>}
    {queueError && <p role="alert" className="mt-4 whitespace-pre-wrap text-sm text-rose-700 dark:text-rose-300">{queueError}</p>}

    {updatesError && <p className="mt-6 text-xs leading-5 text-rose-300">{updatesError}</p>}

    <BulkUpdates updates={updates} busy={updatesBusy} onQueued={ids => {
      setUpdates(prev => prev.filter(item => !ids.includes(item.app_id)));
      void load();
    }} />

    <div className="mt-8">
      {shownJobs.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="filter-tabs flex flex-wrap gap-2">
            {([["all", "Все"], ["active", "Активные"], ["failed", "Ошибки"], ["done", "Завершённые"]] as const).map(([value, label]) => (
              <button key={value} type="button" aria-pressed={jobFilter === value} onClick={() => setJobFilter(value)} className={`rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${jobFilter === value ? "bg-brand-500/20 text-brand-200 ring-1 ring-brand-400/30" : "bg-white/[0.04] text-slate-500 hover:bg-white/[0.07] hover:text-white"}`}>
                {label}
              </button>
            ))}
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-xs text-muted">
            <input type="checkbox" checked={compact} className="accent-brand-500" onChange={event => {
              setCompact(event.target.checked);
              try { localStorage.setItem("signum.queue.compact", event.target.checked ? "1" : "0"); } catch { /* Выбор остаётся в памяти. */ }
            }} />Компактная очередь
          </label>
          {jobs.some(job => job.status === "done" || job.status === "failed" || job.status === "cancelled") && (
            <button type="button" className="btn-secondary px-2.5 py-1.5 text-[11px]" onClick={() => void command<void>("clear_finished_install_jobs").then(load).catch(e => setQueueError(errorMessage(e)))}>
              <Trash2 size={13} />Очистить завершённые
            </button>
          )}
        </div>
      )}
      <div ref={resultsRef}>
      {!jobsLoaded && shownJobs.length === 0 ? (
        <div role="status" aria-label="Загрузка очереди" className="space-y-3">
          {[0, 1].map(i => (
            <div key={i} className="panel flex items-center gap-4 p-5">
              <Skeleton className="h-9 w-9 rounded-xl" />
              <div className="min-w-0 flex-1">
                <Skeleton className="h-4 w-1/3" />
                <Skeleton className="mt-2 h-3 w-1/2" />
              </div>
            </div>
          ))}
        </div>
      ) : filteredJobs.length === 0 ? (
        <div className="panel flex min-h-72 flex-col items-center justify-center p-6 text-center">
          <div className="rounded-2xl bg-white/5 p-4 text-slate-500"><Download size={30} /></div>
          <h2 className="mt-4 font-bold">{shownJobs.length ? "Ничего не найдено" : "Очередь пуста"}</h2>
          <p className="mt-2 max-w-md text-sm text-slate-500">{shownJobs.length ? "Для этого фильтра задач нет." : "Выберите приложение в каталоге, скачайте его или укажите файл с компьютера. Здесь же появятся обновления для того, что уже стоит на iPhone."}</p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            {shownJobs.length ? (
              <button type="button" className="btn-secondary" onClick={() => setJobFilter("all")}>Показать все</button>
            ) : (
              <>
                <button type="button" className="btn-primary" onClick={() => navigate("/")}>Открыть Каталог</button>
                <button type="button" className="btn-secondary" onClick={() => navigate("/ipa-signing")}>Выбрать IPA-файл</button>
              </>
            )}
          </div>
        </div>
      ) : filteredJobs.map(job => <div id={`install-job-${job.id}`} tabIndex={-1} className="cv-row mb-2 rounded-xl focus:ring-2 focus:ring-brand-500" key={job.id}><JobRow job={job} compact={compact} demo={job.id === tourInstallJob.id} canMove={queuedCount > 1} onChanged={reloadJobs} /></div>)}
      </div>
    </div>
    {history.length > 0 && (
      <section className="mt-10">
        <h2 className="mb-4 font-bold">История действий</h2>
        <div className="space-y-2">
          {history.slice(0, 20).map(entry => (
            <div key={entry.id} className="panel flex items-center justify-between gap-4 p-4">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-100">{entry.title}</div>
                <div className="mt-0.5 truncate text-xs text-slate-600">{entry.subtitle}</div>
                {entry.account_email && <div className="mt-1 text-[10px] text-slate-700">{entry.account_email}</div>}
              </div>
              <div className="shrink-0 text-right">
                <div className={`text-[10px] font-bold uppercase ${entry.status === "done" ? "text-emerald-300" : entry.status === "failed" ? "text-rose-300" : "text-slate-500"}`}>{historyStatusLabel(entry.status)}</div>
                <div className="mt-1 text-[10px] text-slate-700">{new Date(entry.finished_at * 1000).toLocaleString("ru-RU")}</div>
              </div>
            </div>
          ))}
        </div>
      </section>
    )}
    {activation && (
      <ActivationModal
        appTitle={activation.appTitle}
        activation={activation.data}
        onClose={() => setActivation(null)}
      />
    )}
  </div>;
}

function formatEta(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  if (minutes >= 60) return `${Math.floor(minutes / 60)} ч ${minutes % 60} мин`;
  return minutes ? `${minutes} мин ${seconds % 60} с` : `${seconds} с`;
}

function DownloadStats({ job }: { job: InstallJob }) {
  const { downloaded_bytes: received, total_bytes: total, speed_bps: speed, eta_seconds: eta } = job;
  const size = (n: number) => <span title={`${n.toLocaleString("ru-RU")} Б`}>{formatBytes(n)}</span>;
  return <div className="mt-2 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-xs tabular-nums">
    <span className="font-medium">
      {received != null ? <>Скачано {size(received)}{total != null && <> из {size(total)}</>}</> : total != null && <>Размер {size(total)}</>}
    </span>
    {!job.paused && received !== total && <span>{speed == null ? "Измеряем скорость…" : speed === 0 ? "Нет новых данных" : `${formatBytes(speed)}/с`}</span>}
    {!job.paused && speed != null && speed > 0 && eta != null && eta > 0 && <span className="text-muted">Осталось ≈ {formatEta(Math.ceil(eta))}</span>}
  </div>;
}

function JobRowImpl({ job, onChanged, canMove, compact, demo = false }: { job: QueueJob; onChanged: () => Promise<void>; canMove: boolean; compact: boolean; demo?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const collapsed = compact && !demo && !expanded && !job.error;
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const running = job.status === "running";
  const downloading = running && job.phase === "download";
  const paused = downloading && job.paused;
  const waiting = running && job.phase === "waiting_device";
  const verifying = running && job.phase === "verifying";
  const Icon = paused ? Pause : job.status === "done" ? CheckCircle2 : job.status === "failed" ? XCircle : job.status === "cancelled" ? X : running && !waiting ? LoaderCircle : CircleDashed;
  const tone = job.status === "done" ? "text-emerald-700 dark:text-emerald-400" : job.status === "failed" ? "text-rose-700 dark:text-rose-400" : running && !paused && !waiting ? "text-brand-600 dark:text-brand-300" : "text-muted";
  const exportJob = job.kind === "export" || job.kind === "open_exports";
  const details = job.error
    ? exportJob && job.error.startsWith("Не удалось выполнить операцию. Проверьте Apple ID, подключение iPhone")
      ? "Не удалось скачать файл. Проверьте интернет, вход в Apple ID и доступ к папке экспорта. Подключать iPhone для скачивания не нужно."
      : errorMessage(job.error)
    : job.message;
  // Подсказка из Rust точнее общей; если в тексте ошибки уже есть «Что сделать» — не дублируем.
  const actionHint = !job.error ? "" : job.error_hint ?? (/что сделать/i.test(details) ? "" : errorHint(details, exportJob));
  const canCancel = job.status === "queued" || job.status === "running";
  const hasStats = downloading && (job.downloaded_bytes != null || job.total_bytes != null || job.speed_bps != null || job.eta_seconds != null);
  const percent = hasStats && job.downloaded_bytes != null && job.total_bytes != null && job.total_bytes > 0
    ? Math.min(100, 100 * job.downloaded_bytes / job.total_bytes)
    : hasStats ? null : job.percent;
  const indeterminate = running && (sendingIpa(job) || percent == null || (!hasStats && percent < 1));
  const showBar = running && !waiting && !verifying && !(paused && indeterminate);

  async function togglePause() {
    setBusy(true);
    try {
      await command<void>("set_download_paused", { jobId: job.id, paused: !paused });
      await onChanged();
    } catch (e) {
      window.alert(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    setBusy(true);
    try {
      await command<void>("cancel_install_job", { jobId: job.id });
      onChanged();
    } catch (e) {
      window.alert(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function retry() {
    setBusy(true);
    try {
      await command<string>("retry_install_job", { jobId: job.id });
      onChanged();
    } catch (e) {
      window.alert(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function move(direction: number) {
    setBusy(true);
    try { await command("move_install_job", { jobId: job.id, direction }); onChanged(); }
    catch (error) { window.alert(errorMessage(error)); }
    finally { setBusy(false); }
  }

  async function copyError() {
    if (!details) return;
    try {
      await navigator.clipboard.writeText(details);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      const area = document.createElement("textarea");
      area.value = details;
      area.style.position = "fixed";
      area.style.left = "-9999px";
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      document.body.removeChild(area);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  }

  return <div className={`panel ${collapsed ? "px-3 py-2" : running || job.error ? "p-4" : "px-4 py-3"}`} data-tour={demo ? "install-job" : undefined}>
    <div className="flex items-start gap-3"><div className={`mt-1 ${tone}`}><Icon size={18} className={Icon === LoaderCircle ? "motion-safe:animate-spin" : ""} /></div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-auto break-words"><h3 className="font-semibold">{job.title}</h3>{!collapsed && <p className="mt-0.5 text-xs text-muted">{job.subtitle}</p>}</div>
          <div className="flex flex-wrap items-center gap-2">
            <div className={`text-xs font-semibold tabular-nums ${tone}`}>
              {statusLabel(job)}{showBar && !indeterminate && percent != null && ` · ${Math.floor(percent)}%`}
            </div>
            {compact && !demo && !job.error && <button type="button" className="btn-secondary px-2 py-1 text-xs" aria-expanded={expanded}
              onClick={() => setExpanded(value => !value)}>{expanded ? "Свернуть" : "Подробнее"}</button>}
            {canMove && job.status === "queued" && !demo && <>
              <button type="button" className="btn-secondary px-2 py-1.5 text-xs" title="В начало очереди, без прерывания текущей задачи"
                disabled={busy} onClick={() => void move(-2)} aria-label={`В начало очереди: ${job.title}`}>В начало</button>
              <button className="btn-secondary p-2" title="Выше" disabled={busy} onClick={() => void move(-1)} aria-label={`Поднять ${job.title} в очереди`}><ArrowUp size={14} /></button>
              <button className="btn-secondary p-2" title="Ниже" disabled={busy} onClick={() => void move(1)} aria-label={`Опустить ${job.title} в очереди`}><ArrowDown size={14} /></button>
            </>}
            {downloading && !demo && (job.can_pause || paused) && (
              <button type="button" disabled={busy} onClick={() => void togglePause()} className="btn-secondary px-3 py-1.5 text-xs"
                aria-label={`${paused ? "Продолжить" : "Приостановить"} загрузку ${job.title}`}>
                {paused ? <><Play size={14} />Продолжить</> : <><Pause size={14} />Пауза</>}
              </button>
            )}
            {canCancel && <button disabled={busy} onClick={() => void cancel()} className="btn-secondary px-3 py-1.5 text-xs"><X size={13} />Отменить</button>}
            {job.status === "failed" && job.retryable && <button disabled={busy} onClick={() => void retry()} className="btn-secondary px-2.5 py-1.5 text-[11px]"><RotateCcw size={13} />Повторить</button>}
            {job.kind === "export" && job.status === "done" && <button type="button" onClick={() => void command<void>("open_exports_folder")} className="btn-secondary px-2.5 py-1.5 text-[11px]">Папка</button>}
          </div>
        </div>
        {!collapsed && <JobStages job={job} />}
        {showBar && <div role="progressbar" aria-label={job.title} aria-valuenow={indeterminate ? undefined : percent ?? undefined} className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-500/15">
          {indeterminate ? (
            <div className="signum-progress-indeterminate h-full w-2/5 rounded-full bg-brand-500 motion-reduce:!animate-none" />
          ) : (
            <div className={`h-full rounded-full ${paused ? "bg-slate-500" : "bg-brand-500"}`} style={{ width: `${percent}%` }} />
          )}
        </div>}
        {hasStats ? <DownloadStats job={job} /> : job.status === "failed" && details ? (
          <div className="mt-3 rounded-xl border border-rose-400/15 bg-rose-500/[0.06] p-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <p className="select-text whitespace-pre-wrap break-words text-xs leading-5 text-rose-800 dark:text-rose-100">{details}</p>
                {actionHint && <p className="mt-2 border-t border-rose-400/15 pt-2 text-xs font-medium text-rose-800 dark:text-rose-200">Что сделать: {actionHint}</p>}
              </div>
              <button type="button" onClick={() => void copyError()} className="btn-secondary shrink-0 px-2.5 py-1.5 text-[11px]">
                <Copy size={13} />{copied ? "Скопировано" : "Копировать"}
              </button>
            </div>
          </div>
        ) : (
          (!collapsed || running) && !paused && details && details !== statusLabel(job) && <p className="mt-2 break-words text-xs text-muted">{details}</p>
        )}
        {!collapsed && job.status === "done" && job.transferSummary && <p className="mt-1 text-xs tabular-nums text-muted">{job.transferSummary}</p>}
        {!demo && job.can_redirect && canCancel && job.phase !== "shared" && job.phase !== "install" && <JobDelivery jobId={job.id} onChanged={onChanged} />}


      </div>
    </div>
  </div>;
}

// Строка задания в memo: события прогресса меняют только своё задание (map со spread),
// остальные строки сохраняют ссылку и не перерисовываются.
const JobRow = memo(JobRowImpl);

function errorHint(message: string, exportJob = false): string {
  const value = message.toLowerCase();
  if (!exportJob && (value.includes("apiinternalerror") || value.includes("медиаматериалы и покупки") || value.includes("ixerrordomain"))) return "";
  if (!exportJob && (value.includes("iphone") || value.includes("устройств"))) return "разблокируйте iPhone, проверьте кабель и нажмите «Доверять устройству».";
  if (value.includes("apple id") || value.includes("сесс") || value.includes("войдите") || value.includes("2fa")) return "откройте «Аккаунт», обновите вход и повторите задачу.";
  if (value.includes("мест") || value.includes("disk") || value.includes("space")) return "освободите место на компьютере или выберите другую папку загрузок.";
  if (value.includes("сеть") || value.includes("интернет") || value.includes("network") || value.includes("timeout") || value.includes("соединен")) return "проверьте интернет и повторите задачу.";
  if (!exportJob && (value.includes("совместим") || value.includes("ios"))) return "проверьте совместимость версии с iOS устройства.";
  return "повторите задачу; если ошибка остаётся, скопируйте текст и отправьте его в поддержку.";
}
