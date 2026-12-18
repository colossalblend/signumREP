import { listen } from "@tauri-apps/api/event";
import { LoaderCircle, Users } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { command, errorMessage } from "../lib/tauri";
import type { AppleAccountInfo, AuthStatus } from "../types";
import Checkbox from "./Checkbox";

type Item = { appStoreId: string; title: string; bundleId?: string; removedFromStore?: boolean };
type Progress = { email: string; completed: number; total: number };
type Result = {
  results: { email: string; ok: number; failed: string[]; warnings: string[] }[];
  restoredAccount?: string | null;
  restoreError?: string | null;
};

export default function AccountPurchase({ items, disabled, onSuccess, compact }: {
  items: Item[];
  compact?: boolean;
  disabled: boolean;
  onSuccess: () => void;
}) {
  const [selection, setSelection] = useState<Item[] | null>(null);
  const error = items.length > 50 ? "Выберите до 50 приложений."
    : items.some(item => item.removedFromStore) ? "Снимите отметки с удалённых приложений."
    : items.some(item => !/^\d+$/.test(item.appStoreId)) ? "Для покупки нужен App Store ID." : "";
  return (
    <>
      <button type="button" className={`btn-secondary ${compact ? "px-4 py-2 text-xs" : "w-full"}`} disabled={disabled || !items.length || !!error}
        onClick={() => setSelection(items)}>
        <Users size={15} /> Купить на нескольких Apple ID
      </button>
      {error && <span className="text-xs text-muted">{error}</span>}
      {selection && <PurchaseDialog items={selection} onClose={success => {
        setSelection(null);
        if (success) onSuccess();
      }} />}
    </>
  );
}

function PurchaseDialog({ items, onClose }: { items: Item[]; onClose: (success: boolean) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [accounts, setAccounts] = useState<AppleAccountInfo[]>([]);
  const [emails, setEmails] = useState<string[]>([]);
  const [phase, setPhase] = useState<"loading" | "choose" | "confirm" | "busy" | "done">("loading");
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const busy = phase === "busy";

  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    let active = true;
    void command<AuthStatus>("get_auth_status").then(auth => {
      if (!active) return;
      const ready = auth.accounts.filter(account => account.active || account.session_saved);
      if (!auth.authenticated || !ready.length) setError("Сначала войдите в Apple ID в разделе «Аккаунт».");
      else setAccounts(ready);
    }).catch(reason => {
      if (active) setError(errorMessage(reason));
    }).finally(() => { if (active) setPhase("choose"); });
    return () => { active = false; node.close(); };
  }, []);

  async function purchase() {
    if (phase !== "confirm" || !emails.length || emails.length > 20) return;
    setPhase("busy");
    setError("");
    const stop = await listen<Progress>("purchase-account-progress", ({ payload }) => {
      if (emails.some(email => email.toLowerCase() === payload.email.toLowerCase())) setProgress(payload);
    }).catch(reason => console.warn("purchase-account-progress", reason));
    try {
      const summary = await command<Result>("purchase_apps_on_accounts", {
        input: { confirmed: true, items: items.map(({ appStoreId, bundleId, title }) => ({ appStoreId, bundleId, title })), accountEmails: emails },
      });
      setResult(summary);
      if (summary.restoreError || !summary.restoredAccount) {
        setError(`Не удалось вернуть исходный Apple ID. Войдите снова в разделе «Аккаунт». ${summary.restoreError ?? ""}`);
      }
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      stop?.();
      setPhase("done");
    }
  }

  const rows = emails.map(email => result?.results.find(row => row.email.toLowerCase() === email.toLowerCase()));
  function close() {
    if (!busy) onClose(!!result && !error && rows.every(row => row?.ok === items.length && !row.failed.length));
  }

  return (
    <dialog ref={dialog} aria-label="Покупка на нескольких Apple ID"
      className="fixed inset-0 m-auto w-[min(28rem,92vw)] rounded-2xl bg-[var(--surface-dialog)] p-0 text-theme shadow-dialog backdrop:bg-black/60"
      onCancel={event => { event.preventDefault(); close(); }}>
      <div className="flex max-h-[85vh] flex-col gap-4 p-5">
        <header>
          <h2 className="text-base font-bold">{phase === "done" ? "Итоги покупки" : phase === "confirm" ? "Подтвердите покупку" : "Покупка на Apple ID"}</h2>
          {items.length === 1 ? <p className="mt-1 truncate text-sm">{items[0].title}</p> : (
            <details className="mt-1 text-xs text-muted">
              <summary className="cursor-pointer">Приложений: {items.length}</summary>
              <ul className="mt-2 max-h-24 overflow-auto">{items.map(item => <li key={item.appStoreId}>{item.title}</li>)}</ul>
            </details>
          )}
        </header>
        {(phase === "loading" || busy) && <p role="status" className="flex items-center gap-2 text-sm">
          <LoaderCircle size={16} className="shrink-0 animate-spin" />
          {progress ? <span className="break-all tabular-nums">{progress.email} · {progress.completed} из {progress.total}</span>
            : busy ? `Покупаем на ${emails.length} Apple ID…` : "Загружаем Apple ID…"}
        </p>}
        {phase === "choose" && accounts.length > 0 && <>
          <div className="flex justify-between text-xs">
            <span>Выбрано Apple ID: {emails.length} из {Math.min(accounts.length, 20)}</span>
            {accounts.length <= 20 && <button className="font-semibold hover:underline"
              onClick={() => setEmails(emails.length === accounts.length ? [] : accounts.map(a => a.email))}>
              {emails.length === accounts.length ? "Снять все" : "Выбрать все"}
            </button>}
          </div>
          <div className="space-y-1 overflow-y-auto">
            {accounts.map(({ email, active }) => <Checkbox key={email} className="!px-3 !py-2 break-all"
              checked={emails.includes(email)} disabled={emails.length >= 20 && !emails.includes(email)}
              label={<>{email}{active && <span className="ml-2 text-xs text-muted">Текущий</span>}</>}
              onChange={checked => setEmails(checked ? [...emails, email] : emails.filter(value => value !== email))} />)}
          </div>
        </>}
        {phase === "confirm" && <>
          <ul className="overflow-auto break-all text-sm">{emails.map(email => <li key={email}>{email}</li>)}</ul>
          <p className="rounded-lg bg-amber-400/10 p-3 text-xs leading-5">Проверьте выбранные Apple ID перед покупкой.</p>
        </>}
        {result && <div role="status" className="space-y-3 overflow-auto break-words text-sm">
          {emails.map((email, index) => {
            const row = rows[index];
            return <div key={email}>
              <div className="flex flex-wrap justify-between gap-1"><strong>{email}</strong>
                <span className="tabular-nums">{row ? `Куплено: ${row.ok} из ${items.length}` : "Пропущено"}</span>
              </div>
              {row?.failed.map((reason, i) => <p key={i} className="text-xs text-rose-300">Ошибка: {reason}</p>)}
              {row?.warnings.map((warning, i) => <p key={i} className="text-xs">Внимание: {warning}</p>)}
            </div>;
          })}
          {!error && <p className="border-t border-subtle pt-3 text-xs">Активный Apple ID: {result.restoredAccount}</p>}
        </div>}
        {error && <p role="alert" className="overflow-auto break-words text-xs text-rose-300">{error}</p>}
        <footer className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn-secondary" disabled={busy}
            onClick={() => phase === "confirm" ? setPhase("choose") : close()}>
            {phase === "confirm" ? "Назад" : "Закрыть"}
          </button>
          {phase === "choose" && accounts.length > 0 && <button className="btn-primary" disabled={!emails.length}
            onClick={() => setPhase("confirm")}>Далее</button>}
          {phase === "confirm" && <button className="btn-primary" onClick={() => void purchase()}>Купить · {emails.length} Apple ID</button>}
        </footer>
      </div>
    </dialog>
  );
}
