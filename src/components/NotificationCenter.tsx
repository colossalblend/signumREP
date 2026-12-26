import { listen } from "@tauri-apps/api/event";
import { Bell, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { ProgressEvent } from "../types";

type Notice = {
  title: string;
  jobId?: string;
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
    function add(title: string, path: Notice["path"], jobId?: string) {
      if (disposed) return;
      const notice = { title, path, jobId, read: false, time: Date.now() };
      setItems(previous => {
        if (jobId && previous.some(item => item.jobId === jobId && item.title === title)) return previous;
        const rest = previous.filter(item => jobId ? item.jobId !== jobId : item.title !== title);
        return [notice, ...rest].slice(0, 40);
      });
    }
    const subscriptions = [
      listen<ProgressEvent>("install-progress", ({ payload }) => {
        if (!payload?.job_id) return;
        const { job_id, status, phase, version_unconfirmed } = payload;
        if (status === "running" && phase === "waiting_device") {
          add("Ожидается подключение iPhone", "/installs", job_id);
        } else if (status === "done") {
          const title = phase === "shared" ? "IPA передан по QR"
            : version_unconfirmed ? "Версия на iPhone не подтверждена" : "Задание выполнено";
          add(title, "/installs", job_id);
        } else if (status === "failed" || status === "cancelled") {
          add(status === "failed" ? "Ошибка в очереди" : "Задание отменено", "/installs", job_id);
        }
      }),
      listen("session-expired", () => add("Войдите в Apple ID повторно", "/account")),
      listen("app-update-found", () => add("Доступно обновление приложения", "/installs")),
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
    <button type="button" className="nav-link flex h-9 min-w-9 items-center justify-center gap-1 rounded-lg px-2 hover:bg-slate-500/10 active:bg-slate-500/20 focus-visible:ring-2 focus-visible:ring-brand-500"
      aria-haspopup="dialog" aria-label={`Уведомления, непрочитанных: ${unread}`} title="Уведомления" onClick={() => dialog.current?.showModal()}>
      <Bell size={17} />{unread > 0 && <span className="text-xs font-semibold tabular-nums">{unread}</span>}
    </button>
    <dialog ref={dialog} aria-labelledby="notices-title" className="m-auto w-[440px] max-w-[94vw] rounded-xl bg-transparent p-0 text-theme backdrop:bg-black/40">
      <div className="panel p-4" style={{ background: "var(--surface-dialog)" }}>
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold" id="notices-title">Уведомления</h2>
          <button type="button" className="btn-secondary p-2" aria-label="Закрыть уведомления" onClick={() => dialog.current?.close()}><X size={16} /></button>
        </div>
        {unavailable && <p role="alert" className="mt-3 text-sm">Часть уведомлений недоступна. Проверьте очередь установок.</p>}
        {items.length === 0 ? <p className="my-4 text-sm">Здесь появятся результаты заданий и запросы на подключение iPhone.</p> : <>
          <ul className="my-3 max-h-[52vh] divide-y divide-slate-500/20 overflow-y-auto">
            {items.map(item => <li key={item.jobId ?? item.title}>
              <button type="button" className="w-full rounded-lg p-3 text-left hover:bg-slate-500/10 active:bg-slate-500/20 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500" onClick={() => {
                markRead(item);
                pendingJob = item.jobId;
                dialog.current?.close();
                navigate(item.path);
              }}>
                <span className={`block text-sm ${item.read ? "" : "font-semibold"}`}>{item.title}</span>
                <span className="text-xs text-muted">{item.read ? "Прочитано" : "Новое"} · {new Date(item.time).toLocaleTimeString("ru-RU")} · {item.path === "/account" ? "Аккаунт" : "Установки"} →</span>
              </button>
            </li>)}
          </ul>
          <div className="flex justify-between gap-2">
            <button type="button" className="btn-secondary text-xs" disabled={!unread} onClick={() => markRead()}>Прочитать все</button>
            <button type="button" className="btn-secondary text-xs" onClick={() => setItems([])}>Очистить</button>
          </div>
        </>}
      </div>
    </dialog>
  </>;
}
