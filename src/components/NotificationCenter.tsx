import { listen } from "@tauri-apps/api/event";
import { AlertCircle, ArrowUpCircle, Bell, BellCheck, CheckCheck, CheckCircle2, ChevronRight, CircleMinus, LogIn, Smartphone, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { AppUpdateFoundEvent, ProgressEvent } from "../types";
import "./NotificationCenter.css";

const icons = { device: Smartphone, done: CheckCircle2, error: AlertCircle, cancelled: CircleMinus, account: LogIn, update: ArrowUpCircle };

type Notice = {
  key: string;
  kind: keyof typeof icons;
  title: string;
  jobId?: string;
  updateAppId?: string;
  path: "/account" | "/installs";
  read: boolean;
  time: number;
};

// Идентификатор не попадает в URL, history.state или постоянное хранилище.
let pendingJob: string | undefined;
export function takeNoticeJob() {
  const id = pendingJob;
  pendingJob = undefined;
  return id;
}

export default function NotificationCenter() {
  const navigate = useNavigate();
  const dialog = useRef<HTMLDialogElement>(null);
  const [items, setItems] = useState<Notice[]>([]);
  const [unavailable, setUnavailable] = useState(false);
  const unread = items.filter(item => !item.read).length;

  useEffect(() => {
    let disposed = false;
    function add(kind: Notice["kind"], title: string, path: Notice["path"], jobId?: string, updateAppId?: string) {
      if (disposed) return;
      const key = jobId ? `job:${jobId}` : updateAppId ? `update:${updateAppId}` : kind;
      const notice = { key, kind, title, path, jobId, updateAppId, read: false, time: Date.now() };
      setItems(previous => {
        if (previous.some(item => item.key === key && item.title === title)) return previous;
        const rest = previous.filter(item => item.key !== key);
        return [notice, ...rest].slice(0, 40);
      });
    }
    const subscriptions = [
      listen<ProgressEvent>("install-progress", ({ payload }) => {
        if (!payload?.job_id) return;
        const { job_id, status, phase, version_unconfirmed } = payload;
        if (status === "running" && phase === "waiting_device") {
          add("device", "Ожидается подключение iPhone", "/installs", job_id);
        } else if (status === "done") {
          const title = phase === "shared" ? "IPA передан по QR"
            : version_unconfirmed ? "Версия на iPhone не подтверждена" : "Задание выполнено";
          add(version_unconfirmed ? "device" : "done", title, "/installs", job_id);
        } else if (status === "failed" || status === "cancelled") {
          add(status === "failed" ? "error" : "cancelled", status === "failed" ? "Ошибка в очереди" : "Задание отменено", "/installs", job_id);
        }
      }),
      listen("session-expired", () => add("account", "Войдите в Apple ID повторно", "/account")),
      listen<AppUpdateFoundEvent>("app-update-found", ({ payload }) => {
        if (payload?.app_id) add("update", `Обновление: ${payload.title} · ${payload.remote_version}`, "/installs", undefined, payload.app_id);
      }),
    ];
    subscriptions.forEach(sub => void sub.catch(() => { if (!disposed) setUnavailable(true); }));
    return () => {
      disposed = true;
      subscriptions.forEach(sub => void sub.then(off => off(), () => undefined));
    };
  }, []);

  function markRead(notice?: Notice) {
    setItems(previous => previous.map(item => !notice || item === notice ? { ...item, read: true } : item));
  }

  return <>
    <button type="button" className="notice-trigger sg-focus"
      aria-haspopup="dialog" aria-label={`Уведомления, непрочитанных: ${unread}`} title="Уведомления" onClick={() => dialog.current?.showModal()}>
      <Bell size={17} />{unread > 0 && <span key={unread}>{unread}</span>}
    </button>
    <dialog ref={dialog} aria-labelledby="notices-title" className="notice-dialog" onClick={event => {
      if (event.target === event.currentTarget) dialog.current?.close();
    }}>
      <div className="notice-content">
        <header>
          <h2 id="notices-title">Уведомления</h2>
          {unread > 0 && <span className="sg-chip">Новых: {unread}</span>}
          <button type="button" className="btn-secondary ml-auto p-2" aria-label="Закрыть уведомления" onClick={() => dialog.current?.close()}><X size={16} /></button>
        </header>
        {unavailable && <p role="alert" className="mt-3 text-sm">Часть уведомлений недоступна. Проверьте очередь установок.</p>}
        {items.length === 0 ? <div className="notice-empty"><span className="sg-emblem"><BellCheck size={24} /></span>
          <strong>Уведомлений пока нет</strong><p>Здесь появятся результаты установок, обновления и запросы на подключение iPhone.</p></div> : <>
          <ul>
            {items.map(item => {
              const Icon = icons[item.kind];
              const time = new Date(item.time);
              return <li key={item.key} data-kind={item.kind} data-read={item.read}>
                <button type="button" className="notice-item sg-focus" onClick={() => {
                  markRead(item);
                  pendingJob = item.jobId;
                  dialog.current?.close();
                  navigate(item.path, item.updateAppId ? { state: { updateAppId: item.updateAppId } } : undefined);
                }}>
                  <span className="sg-emblem"><Icon size={18} aria-hidden /></span>
                  <span>{item.title}<small>{!item.read && <b>Новое · </b>}{item.path === "/account" ? "Аккаунт" : "Установки"} · <time dateTime={time.toISOString()}>{time.toLocaleTimeString("ru-RU")}</time></small></span>
                  <ChevronRight size={16} aria-hidden />
                </button>
              </li>;
            })}
          </ul>
          <footer>
            <button type="button" className="btn-secondary text-xs" disabled={!unread} onClick={() => markRead()}><CheckCheck size={15} />Прочитать все</button>
            <button type="button" className="btn-secondary text-xs" onClick={() => setItems([])}><Trash2 size={15} />Очистить</button>
          </footer>
        </>}
      </div>
    </dialog>
  </>;
}
