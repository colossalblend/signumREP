import {
  Activity, AlertCircle, Check, CheckCircle2, Clock, Eye, FileText, HardDrive, Info,
  ListChecks, Play, RefreshCw, Send, TriangleAlert, X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatBytes } from "../lib/appData";
import { command, errorMessage } from "../lib/tauri";
import "./DiagnosticCenter.css";

type Entry = { time: number; job: string; event: string; step: string; code: string };
type Preview = { ticket: string; body: string };
type Stats = { files: number; bytes: number };

const events = new Map(Object.entries({
  start: { label: "Задача запущена", icon: Play, tone: "accent" },
  begin: { label: "Начало этапа", icon: Play, tone: "muted" },
  phase: { label: "В работе", icon: Activity, tone: "accent" },
  ok: { label: "Этап пройден", icon: Check, tone: "ok" },
  error: { label: "Ошибка этапа", icon: TriangleAlert, tone: "warn" },
  failed: { label: "Задача не выполнена", icon: AlertCircle, tone: "error" },
  done: { label: "Задача выполнена", icon: CheckCircle2, tone: "ok" },
  cancelled: { label: "Отменено", icon: X, tone: "muted" },
  notice: { label: "Сообщение журнала", icon: Info, tone: "warn" },
}));
const steps = new Map(Object.entries({
  catalog: "Каталог", export: "Экспорт", local: "Локальный IPA", sign: "Подпись", manifest: "Манифест", folder: "Папка экспорта",
  preparing: "Подготовка", auth: "Вход", purchase: "Получение лицензии", resolve: "Поиск версии", region: "Регион магазина",
  download: "Загрузка", verifying: "Проверка IPA", waiting_device: "Ожидание устройства", device: "Устройство", install: "Установка",
  shared: "Общий доступ", restore_data: "Восстановление данных", backup_data: "Резервная копия", complete: "Завершение",
  cancelled: "Отмена", resume: "Возобновление", other: "Другой этап", ios_reply: "Ответ iOS", qr: "Передача по QR",
  qr_to_device: "Переход к устройству", find_usb: "Поиск по USB", find_wifi: "Поиск по Wi-Fi", route_changed: "Смена подключения",
  preflight_usb: "Проверка USB", preflight_wifi: "Проверка Wi-Fi", preflight: "Проверка совместимости", installed_apps: "Список приложений",
  reconnect: "Переподключение", send_usb: "Передача по USB", send_wifi: "Передача по Wi-Fi", installer: "Установщик",
  confirm_after_timeout: "Проверка результата после ожидания", upgrade: "Обновление на устройстве", native_version: "Проверка версии",
  ipatool: "Загрузка из магазина", locate_ipa: "Поиск файла IPA", build_id: "Сверка сборки", reuse_ipa: "Повторное использование IPA",
  prepare_ipa: "Подготовка IPA", save_download: "Сохранение загрузки", parked: "Задача отложена",
}));

const advice = new Map<string, string>();
function explain(codes: string, text: string) {
  for (const code of codes.split(" ")) advice.set(code, text);
}
explain("DNS_ERROR NETWORK_TIMEOUT NETWORK_UNREACHABLE SEARCH_FAILED STORE_PROBE_INCOMPLETE RESPONSE_PARSE_FAILED", "Нет корректного ответа сервера. Проверьте сеть и DNS, повторите запрос позже.");
explain("RATE_LIMITED SIGNING_LIMIT_REACHED", "Достигнут лимит запросов или подписей. Дождитесь сброса лимита.");
explain("DEVICE_FULL", "Не хватает места на устройстве. Освободите память на iPhone или iPad.");
explain("DISK_FULL DOWNLOAD_WRITE PERMISSION_DENIED", "Не удалось записать файл. Проверьте свободное место и права на папку загрузок компьютера.");
explain("DEVICE_TRUST_PENDING DEVICE_TRUST_FAILED", "Нет доверенного соединения. Разблокируйте устройство и подтвердите доверие компьютеру.");
explain("DEVICE_NOT_FOUND AFC_WRITE TRANSFER_FAILED LINK_LOST IOS_UNKNOWN", "Нет устойчивой связи с устройством. Подключите его по USB, разблокируйте и повторите проверку.");
explain("IOS_TOO_OLD IPA_MIN_IOS", "Проверьте минимальную версию iOS. Выберите совместимую сборку приложения.");
explain("IOS_INSTALL_BUSY IOS_API_INTERNAL INSTALL_UNCONFIRMED TOOL_TIMEOUT ALREADY_INSTALLED", "Проверьте установленную версию на устройстве. Дождитесь окончания установки, прежде чем повторять её.");
explain("IOS_VERIFICATION APP_VERIFICATION_FAILED BUNDLE_EXTENSION_MISMATCH", "iOS не подтвердила приложение. Проверьте подпись, профиль и идентификаторы расширений.");
explain("BUILD_MISSING BUILD_MISMATCH BUNDLE_MISMATCH STORE_ID STORE_BUNDLE", "Не подтверждена нужная сборка. Обновите список версий и выберите приложение заново.");
explain("STORE_LICENSE STORE_METADATA NOT_PURCHASED OWNER_MISMATCH OWNER_MISSING", "Проверьте лицензию: войдите в аккаунт, с которого приложение было получено в App Store.");
explain("APP_NOT_IN_STORE STOREFRONT_MISMATCH", "Проверьте доступность приложения в регионе аккаунта.");
explain("NO_ACTIVE_ACCOUNT NOT_LOGGED_IN SESSION_EXPIRED PASSWORD_TOKEN_EXPIRED LOGIN_FAILED BAD_PASSWORD SAVED_PASSWORD_MISSING AUTH_PREPARE_FAILED COOKIE_JAR_CORRUPT KEYRING_ITEM_MISSING KEYRING_DECRYPT_FAILED KEYRING_PASSPHRASE_MISSING", "Сеанс входа недоступен. Проверьте выбранный аккаунт и войдите заново.");
explain("SAP_SIGNER_FAILED ANISETTE_UNAVAILABLE", "Не удалось подготовить вход. Проверьте компоненты Apple и перезапустите Signum.");
explain("IPA_MISSING IPA_OPEN IPA_CHANGED", "Файл недоступен или изменился. Выберите исходный IPA заново.");
explain("RESTART_LIMIT QUEUE_DATA_MISSING", "Задача не восстановилась. Создайте её заново из каталога или исходного файла.");
explain("CANCELLED", "Задача отменена. При необходимости запустите её повторно.");

function recommendation(code: string) {
  return advice.get(code) ?? (/^(IPA|ZIP)_/.test(code)
    ? "Не удалось проверить пакет. Скачайте IPA заново и проверьте целостность архива."
    : "Причина не определена. Проверьте соседние этапы этой задачи и сохраните журнал для поддержки.");
}

export function CleanupSummary() {
  const [stats, setStats] = useState<Stats | null>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let disposed = false;
    const refresh = () => void command<Stats | null>("download_cleanup_stats").then(value => {
      if (!disposed) { setStats(value); setFailed(false); }
    }).catch(() => { if (!disposed) setFailed(true); });
    refresh();
    const timer = window.setInterval(refresh, 30000);
    return () => { disposed = true; window.clearInterval(timer); };
  }, []);
  const exact = stats ? `${stats.bytes.toLocaleString("ru-RU")} байт` : undefined;
  return <div className="diag-center diag-panel sg-surface sg-enter">
    <div className="diag-heading">
      <span className="sg-emblem"><HardDrive size={20} aria-hidden /></span>
      <div className="diag-schedule">
        <h3>Автоочистка</h3>
        <span className="sg-chip"><Clock size={12} aria-hidden /> Каждые 6 часов</span>
      </div>
    </div>
    <div className="diag-cleanup" role="status" aria-atomic="true">
      {failed ? <p><TriangleAlert size={16} aria-hidden />Статистика недоступна. Проверим снова через 30 секунд.</p>
        : !stats ? <p><Clock size={16} aria-hidden />{stats === undefined ? "Получаем статистику…" : "Первая проверка — через 30 секунд после запуска."}</p>
        : <dl>
          <div>
            <dt>Освобождено за сеанс</dt>
            <dd key={stats.bytes} className="sg-enter" title={exact}>
              {formatBytes(stats.bytes)}{stats.bytes >= 1024 && <span className="sr-only"> ({exact})</span>}
            </dd>
          </div>
          <div><dt>Удалено файлов</dt><dd>{stats.files.toLocaleString("ru-RU")}</dd></div>
        </dl>}
    </div>
    <p>Signum удаляет временные файлы загрузок и пакеты обновлений старше 7 дней. Файлы активных задач, данные для докачки и выбранное обновление сохраняются.</p>
  </div>;
}

const localDay = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", year: "numeric" });
const localTime = new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

function isIssue(row: Entry) {
  return row.event === "failed" || row.event === "error" || row.event === "notice";
}

function EventTimeline({ rows }: { rows: Entry[] }) {
  const groups: { day: string; job: string; items: { row: Entry; date: Date | null }[] }[] = [];
  for (const row of rows) {
    const time = new Date(row.time * 1000);
    const date = Number.isNaN(time.getTime()) ? null : time;
    const day = date ? localDay.format(date) : "Дата неизвестна";
    const last = groups[groups.length - 1];
    // Объединяем только соседние записи, чтобы не менять порядок параллельных задач.
    if (!last || last.day !== day || last.job !== row.job) {
      groups.push({ day, job: row.job, items: [{ row, date }] });
    } else last.items.push({ row, date });
  }

  return <div className="diag-timeline sg-enter sg-focus" role="region" tabIndex={0} aria-label="События диагностики">
    {groups.map(({ day, job, items }, index) => <section key={index}>
      <h4>
        {job ? <span>Задача <code title={job}>{job.slice(-6)}</code></span> : <span>Журнал приложения</span>}
        <span>{day}</span>
      </h4>
      <ol>
        {items.map(({ row, date }, i) => {
          const { icon: Icon, label, tone } = events.get(row.event) ?? { icon: Info, label: row.event, tone: "muted" };
          return <li key={i} data-tone={tone}>
            <time dateTime={date?.toISOString()}>{date ? localTime.format(date) : "—"}</time>
            <span className="diag-node"><Icon size={15} aria-hidden /></span>
            <div className="diag-detail">
              <div className="diag-line">
                <strong>{label}</strong>
                {row.step && <span>{steps.get(row.step) ?? row.step}</span>}
                {row.code && <code>{row.code}</code>}
              </div>
              {row.code && <p>{recommendation(row.code)}</p>}
            </div>
          </li>;
        })}
      </ol>
    </section>)}
  </div>;
}

type Props = {
  active: boolean; hasLog: boolean; automatic: boolean; busy: boolean;
  setBusy: (value: boolean) => void; setHasLog: (value: boolean) => void;
};

export function DiagnosticCenter({ active, hasLog, automatic, busy, setBusy, setHasLog }: Props) {
  const [preview, setPreview] = useState<Preview>();
  const previewRef = useRef<HTMLPreElement>(null);
  const [message, setMessage] = useState<{ text: string; tone: "muted" | "ok" | "error" }>();
  const [auto, setAuto] = useState(false);
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [rows, setRows] = useState<Entry[]>();
  const [failure, setFailure] = useState("");
  const [refresh, setRefresh] = useState(0);
  const source = auto && automatic;
  const issues = rows?.filter(isIssue) ?? [];
  const visible = issuesOnly ? issues : rows;
  const MessageIcon = message?.tone === "ok" ? CheckCircle2 : message?.tone === "error" ? AlertCircle : Clock;
  useEffect(() => { previewRef.current?.focus(); }, [preview]);
  useEffect(() => { setIssuesOnly(false); }, [source]);
  useEffect(() => {
    let cancelled = false;
    setRows(undefined);
    setFailure("");
    void command<Entry[]>("local_diag_events", { automatic: source }).then(data => {
      if (!cancelled) setRows(data);
    }).catch(e => { if (!cancelled) setFailure(errorMessage(e)); });
    return () => { cancelled = true; };
  }, [source, active, hasLog, refresh]);

  async function reviewOrSend() {
    setBusy(true);
    setMessage({ tone: "muted", text: preview ? "Отправляем отчёт в AppBank…" : "Готовим предпросмотр…" });
    try {
      if (!preview) {
        setPreview(await command<Preview>("preview_diag_log"));
        setMessage(undefined);
      } else {
        const removed = await command<boolean>("send_diag_log", { ticket: preview.ticket });
        setHasLog(!removed);
        setPreview(undefined);
        setMessage({ tone: "ok", text: removed ? "Отчёт отправлен." : "Отчёт отправлен. Локальная запись сохранена." });
      }
    } catch (e) {
      setPreview(undefined);
      setMessage({ tone: "error", text: `${errorMessage(e)} Можно сохранить журнал на компьютер.` });
    } finally { setBusy(false); }
  }

  return <div className="diag-center">
    {!active && hasLog && <section className="diag-panel sg-surface sg-enter">
      <div className="diag-bar">
        <div className="diag-heading">
          <span className="sg-emblem"><FileText size={20} aria-hidden /></span>
          <div>
            <h3>Ручной отчёт для AppBank</h3>
            <p>{preview ? "Проверьте полный текст запроса после маскирования данных." : "Откройте отчёт, чтобы проверить его перед отправкой."}</p>
          </div>
        </div>
        <button type="button" className="btn-secondary" disabled={busy} aria-expanded={!!preview}
          onClick={() => preview ? setPreview(undefined) : void reviewOrSend()}>
          {preview ? <><X size={16} aria-hidden />Закрыть без отправки</> : <><Eye size={16} aria-hidden />Просмотреть отчёт</>}
        </button>
      </div>
      {preview && <div className="diag-preview sg-enter">
        <pre ref={previewRef} className="sg-focus" tabIndex={0} aria-label="Содержимое ручного отчёта">{preview.body}</pre>
        <div className="diag-bar">
          <p>Будет отправлен весь текст выше, независимо от фильтра событий.</p>
          <button type="button" className="btn-primary" disabled={busy} onClick={() => void reviewOrSend()}>
            <Send size={16} aria-hidden />Отправить в AppBank
          </button>
        </div>
      </div>}
    </section>}
    <div role="status" className="diag-message" data-tone={message?.tone}>
      {message && <><MessageIcon size={16} aria-hidden />{message.text}</>}
    </div>
    <section className="diag-panel sg-surface sg-enter">
      <div className="diag-bar">
        <div className="diag-heading">
          <span className="sg-emblem"><Activity size={20} aria-hidden /></span>
          <div>
            <h3>Локальная диагностика</h3>
            <p>До 100 последних событий, сначала новые.</p>
          </div>
        </div>
        <div className="diag-actions">
          {automatic && <label>Запись <select value={source ? "auto" : "manual"} onChange={e => setAuto(e.target.value === "auto")}>
            <option value="manual">Ручная</option><option value="auto">Автоматическая</option>
          </select></label>}
          <button type="button" className="btn-secondary diag-refresh" disabled={!rows && !failure} onClick={() => setRefresh(n => n + 1)}>
            <RefreshCw size={15} aria-hidden />Обновить события
          </button>
        </div>
      </div>
      {failure ? <p role="alert" className="diag-message" data-tone="error"><AlertCircle size={16} aria-hidden />{failure} Попробуйте обновить события.</p>
        : !rows ? <p role="status" className="diag-message"><Clock size={16} aria-hidden />Читаем локальную запись…</p>
        : !rows.length ? <p role="status" className="diag-message"><Info size={16} aria-hidden />
          {source || active ? "Повторите действие и обновите события." : "Для разбора задачи запустите ручную запись и повторите действие."}
        </p> : <>
          <div className="diag-filters sg-segments" role="group" aria-label="Фильтр событий">
            <button type="button" aria-pressed={!issuesOnly} onClick={() => setIssuesOnly(false)}>
              <ListChecks size={15} aria-hidden />Все <b>{rows.length}</b>
            </button>
            <button type="button" aria-pressed={issuesOnly} onClick={() => setIssuesOnly(true)}>
              <TriangleAlert size={15} aria-hidden />Ошибки и предупреждения <b>{issues.length}</b>
            </button>
          </div>
          {rows.some(row => row.event === "error") && <p>После ошибки этапа задача может завершиться успешно.</p>}
          {visible?.length ? <EventTimeline key={String(issuesOnly)} rows={visible} />
            : <p role="status" className="diag-message" data-tone="ok"><CheckCircle2 size={16} aria-hidden />Ошибок и предупреждений нет. Выберите «Все», чтобы увидеть остальные события.</p>}
        </>}
    </section>
  </div>;
}
