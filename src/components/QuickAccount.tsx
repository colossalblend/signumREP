import { Check, ChevronsUpDown, LoaderCircle, Plus, UserRound } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { command, errorMessage } from "../lib/tauri";

type SidebarAccount = { email: string; active: boolean; available: boolean };

export default function QuickAccount() {
  const [accounts, setAccounts] = useState<SidebarAccount[]>([]);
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
      const next = await command<SidebarAccount[]>("sidebar_accounts");
      if (id !== request.current) return;
      setAccounts(next);
    } catch {
      if (id === request.current) {
        setAccounts([]);
        setError("Не удалось загрузить список Apple ID.");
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
        setAccounts([]);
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
      setAccounts(previous => previous.map(account => ({ ...account, active: account.email === email })));
      window.dispatchEvent(new CustomEvent("signum:account-changed"));
    } catch (reason) {
      setError(/сесси|2fa|войдите/i.test(errorMessage(reason)) ? "Войдите снова в «Аккаунте»." : "Не удалось сменить Apple ID.");
      await refresh();
    } finally {
      setPending("");
    }
  }

  const active = accounts.find(account => account.active)?.email;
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
      <button ref={trigger} type="button" aria-expanded={open} aria-label={active ? `Сменить Apple ID: ${active}` : "Выбрать Apple ID"}
        title="Переключить или добавить Apple ID"
        className="flex w-full items-center gap-2 rounded-xl border border-subtle px-3 py-2 text-theme transition-colors hover:bg-black/5 focus-visible:ring-2 focus-visible:ring-brand-400 active:opacity-80 dark:hover:bg-white/5"
        onClick={() => {
          if (!open && !pending) { setError(""); void refresh(); }
          setOpen(!open);
        }}>
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand-500/15 text-accent-text">
          {pending ? <LoaderCircle size={16} className="animate-spin" /> : <UserRound size={16} />}
        </span>
        <span className="min-w-0 flex-1 text-left text-xs">
          <span className="block text-muted">{accounts.length > 1 ? "Сменить Apple ID" : "Apple ID"}</span>
          <span className="block truncate font-medium">{pending ? "Переключаем…" : active || (accounts.length ? "Выбрать" : loading ? "Загрузка…" : "Войти")}</span>
        </span>
        <ChevronsUpDown size={14} className="shrink-0 text-muted" />
      </button>
      {open && <div role="group" aria-label="Сохранённые Apple ID" aria-busy={loading || !!pending}
        className="panel-reveal absolute bottom-full left-0 z-10 mb-2 w-72 rounded-xl border border-subtle bg-[var(--surface-dialog)] p-1 shadow-dialog">
        <div className="max-h-[min(50vh,20rem)] overflow-y-auto">
          {accounts.map(account => {
            const current = account.email === active;
            const ready = account.available;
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
        {!pending && <Link to="/account" state={{ focusLogin: true }} onClick={() => setOpen(false)}
          className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-accent-text transition-colors hover:bg-brand-400/10">
          <Plus size={16} />{accounts.length ? "Добавить Apple ID" : "Войти в Apple ID"}
        </Link>}
      </div>}
    </div>
  );
}
