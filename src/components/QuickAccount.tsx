import { Check, ChevronsUpDown, LoaderCircle, UserRound } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { command, errorMessage } from "../lib/tauri";
import type { AuthStatus } from "../types";

export default function QuickAccount() {
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const request = useRef(0);

  const refresh = useCallback(async () => {
    const id = ++request.current;
    setLoading(true);
    try {
      const next = await command<AuthStatus>("get_auth_status");
      if (id !== request.current) return;
      setStatus(next);
      if (next.accounts.length < 2) setOpen(false);
    } catch {
      if (id === request.current) {
        setStatus(null);
        setOpen(false);
      }
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    function update() {
      setOpen(false);
      setError("");
      if (document.hidden) {
        ++request.current;
        setStatus(null);
      } else void refresh();
    }
    update();
    window.addEventListener("signum:account-changed", update);
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      ++request.current;
      window.removeEventListener("signum:account-changed", update);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, [refresh]);

  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  async function switchTo(email: string) {
    if (pending || loading) return;
    trigger.current?.focus();
    setPending(email);
    setError("");
    try {
      await command<void>("switch_apple_account", { input: { email } });
      setStatus(previous => previous && ({
        ...previous, email,
        accounts: previous.accounts.map(account => ({ ...account, active: account.email === email })),
      }));
      window.dispatchEvent(new CustomEvent("signum:account-changed"));
    } catch (reason) {
      setError(/сесси|2fa|войдите/i.test(errorMessage(reason)) ? "Войдите снова в «Аккаунте»." : "Не удалось сменить Apple ID.");
      await refresh();
    } finally {
      setPending("");
    }
  }

  if (!status || status.accounts.length < 2) return null;
  const active = status.accounts.find(account => account.active)?.email ?? status.email;
  return (
    <div ref={root} className="relative mb-2" onBlur={event => {
      if (event.relatedTarget && !root.current?.contains(event.relatedTarget)) setOpen(false);
    }} onKeyDown={event => {
      if (open && event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
      }
    }}>
      <button ref={trigger} type="button" aria-expanded={open} aria-label={`Сменить Apple ID: ${active ?? "не выбран"}`}
        className="flex w-full items-center gap-2 rounded-lg border border-subtle px-3 py-2 text-theme hover:bg-black/5 focus-visible:ring-2 focus-visible:ring-brand-400 active:opacity-80 dark:hover:bg-white/5"
        onClick={() => {
          if (!open && !pending) { setError(""); void refresh(); }
          setOpen(!open);
        }}>
        {pending || loading ? <LoaderCircle size={16} className="shrink-0 animate-spin" /> : <UserRound size={16} className="shrink-0" />}
        <span className="min-w-0 flex-1 text-left text-xs">
          <span className="block text-muted">Apple ID</span>
          <span className="block truncate font-medium">{pending ? "Переключаем…" : active || "Выбрать"}</span>
        </span>
        <ChevronsUpDown size={14} className="shrink-0 text-muted" />
      </button>
      {open && <div role="group" aria-label="Сохранённые Apple ID" aria-busy={loading || !!pending}
        className="absolute bottom-full left-0 z-10 mb-2 w-72 rounded-xl border border-subtle bg-[var(--surface-dialog)] p-1 shadow-dialog">
        <div className="max-h-[min(50vh,20rem)] overflow-y-auto">
          {status.accounts.map(account => {
            const current = account.email === active;
            const ready = account.session_state === "saved" || account.session_state === "active";
            return <button key={account.email} type="button" aria-current={current} disabled={current || !ready || !!pending || loading}
              onClick={() => void switchTo(account.email)}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-theme enabled:hover:bg-brand-400/10 enabled:active:opacity-80 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-400">
              <span className="min-w-0 flex-1 break-all">{account.email}</span>
              {pending === account.email ? <LoaderCircle size={15} className="shrink-0 animate-spin" />
                : current ? <Check size={16} className="shrink-0 text-brand-400" />
                : !ready && <span className="shrink-0 text-xs text-muted">Нужен вход</span>}
            </button>;
          })}
        </div>
        {error && <p role="alert" className="px-3 py-2 text-xs text-rose-300">{error}</p>}
      </div>}
    </div>
  );
}
