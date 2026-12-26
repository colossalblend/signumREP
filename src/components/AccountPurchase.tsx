import { listen } from "@tauri-apps/api/event";
import { LoaderCircle, ShoppingBag } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { command, errorMessage, type LicensePrefetchStatus } from "../lib/tauri";
import type { AppleAccountInfo } from "../types";
import { profileName, readAppleAuth } from "../lib/appleAccounts";
import { AppleAvatar } from "./AppleProfile";
import Checkbox from "./Checkbox";
import { usePurchaseEvidence } from "../lib/usePurchaseEvidence";

type Item = { appStoreId: string; title: string; bundleId?: string; removedFromStore?: boolean };
type Progress = { email: string; completed: number; total: number };
type Result = {
  results: { email: string; ok: number; failed: string[]; warnings: string[] }[];
  restoredAccount?: string | null;
  restoreError?: string | null;
};

export default function AccountPurchase({ items, disabled, onSuccess, compact, license, owned = false }: {
  items: Item[];
  compact?: boolean;
  license?: LicensePrefetchStatus | null;
  owned?: boolean;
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
        <ShoppingBag size={15} /> Купить на Apple ID
      </button>
      {error && <span className="text-xs text-muted">{error}</span>}
      {selection && createPortal(<PurchaseDialog items={selection} license={license} owned={owned} onClose={success => {
        setSelection(null);
        if (success) onSuccess();
      }} />, document.body)}
    </>
  );
}

function PurchaseDialog({ items, onClose, license, owned }: {
  items: Item[]; onClose: (success: boolean) => void; license?: LicensePrefetchStatus | null; owned: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [accounts, setAccounts] = useState<AppleAccountInfo[]>([]);
  const [emails, setEmails] = useState<string[]>([]);
  const [phase, setPhase] = useState<"loading" | "choose" | "confirm" | "busy" | "done">("loading");
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const busy = phase === "busy";
  const submitting = useRef(false);
  const activeEmail = accounts.find(account => account.active)?.email;
  const currentOwned = owned || license === "cached";
  const inHistory = usePurchaseEvidence(accounts, items.map(item => item.appStoreId));
  const eligible = accounts.filter(account => !(account.active && currentOwned));
  const chosen = emails.filter(email => eligible.some(account => account.email === email));
  const onlyActive = chosen.length === 1 && chosen[0] === activeEmail;

  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    let active = true;
    void readAppleAuth().then(auth => {
      if (!active) return;
      const ready = auth.accounts.filter(account => account.active || account.session_saved);
      if (!auth.authenticated || !ready.length) setError("Сначала войдите в Apple ID в разделе «Аккаунт».");
      else {
        setAccounts(ready);
        setEmails(ready.filter(account => account.active).map(account => account.email));
      }
    }).catch(reason => {
      if (active) setError(errorMessage(reason));
    }).finally(() => { if (active) setPhase("choose"); });
    return () => { active = false; node.close(); };
  }, []);

  async function purchase() {
    if (phase !== "confirm" || submitting.current || !chosen.length || chosen.length > 20) return;
    submitting.current = true;
    setEmails(chosen);
    setPhase("busy");
    setError("");
    const stop = await listen<Progress>("purchase-account-progress", ({ payload }) => {
      if (chosen.some(email => email.toLowerCase() === payload.email.toLowerCase())) setProgress(payload);
    }).catch(reason => console.warn("purchase-account-progress", reason));
    try {
      const summary = await command<Result>("purchase_apps_on_accounts", {
        input: { confirmed: true, items: items.map(({ appStoreId, bundleId, title }) => ({ appStoreId, bundleId, title })), accountEmails: chosen },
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
    if (busy) return;
    onClose(!!result && !error && rows.every(row => row?.ok === items.length && !row.failed.length));
    if (result && (result.restoreError || !result.restoredAccount)) window.dispatchEvent(new CustomEvent("signum:account-changed"));
  }

  return (
    <dialog ref={dialog} aria-label="Покупка на Apple ID"
      className="fixed inset-0 m-auto w-[min(28rem,92vw)] rounded-2xl border border-subtle bg-[var(--surface-dialog)] p-0 text-theme shadow-dialog backdrop:bg-black/60"
      onCancel={event => { event.preventDefault(); close(); }}>
      <div className="flex max-h-[85vh] flex-col gap-4 p-5">
        <header>
          <h2 className="text-lg font-bold">{phase === "done" ? "Итоги покупки" : phase === "confirm" ? "Подтвердите покупку" : "Выберите Apple ID"}</h2>
          {items.length === 1 ? <p className="mt-1 truncate text-sm text-muted">{items[0].title}</p> : (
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
          <div className="flex justify-between text-xs text-muted">
            <span>{eligible.length ? `Выбрано: ${chosen.length} из ${Math.min(eligible.length, 20)}` : "Приложение уже в покупках"}</span>
            {eligible.length > 1 && eligible.length <= 20 && <button className="font-semibold text-accent-text hover:underline"
              onClick={() => setEmails(chosen.length === eligible.length ? [] : eligible.map(a => a.email))}>
              {chosen.length === eligible.length ? "Снять все" : "Выбрать все"}
            </button>}
          </div>
          <div className="space-y-1 overflow-y-auto">
            {accounts.map(({ email, active }) => <Checkbox key={email} className="!px-3 !py-2 break-all"
              checked={chosen.includes(email)} disabled={(active && currentOwned) || (chosen.length >= 20 && !chosen.includes(email))}
              label={<span className="flex items-center gap-3"><AppleAvatar email={email} />
                <span>{profileName(email) && <bdi className="block font-medium">{profileName(email)}</bdi>}{email}</span>
                <span className="ml-auto text-xs text-muted">{active && "Текущий · "}{active && currentOwned ? "Уже куплено" : inHistory(email) ? "В истории покупок" : "Не подтверждено"}</span></span>}
              onChange={checked => setEmails(checked ? [...emails, email] : emails.filter(value => value !== email))} />)}
          </div>
        </>}
        {phase === "confirm" && <>
          {!onlyActive && chosen.length > 0 && <p className="break-words text-sm">Signum переключится на выбранные Apple ID и попробует вернуть исходный{activeEmail ? ` (${activeEmail})` : ""}.</p>}
          <ul className="divide-y divide-[var(--app-border)] overflow-auto break-all text-sm">{chosen.map(email => <li className="flex items-center gap-3 py-2" key={email}><AppleAvatar email={email} />{email}</li>)}</ul>
          {!chosen.length ? <p role="status" className="text-sm text-muted">Приложение уже в покупках.</p> :
            <p className="rounded-xl bg-amber-400/10 p-3 text-xs leading-5">{license === "paid" && chosen.includes(activeEmail ?? "")
              ? "Приложение платное. Деньги спишутся с выбранных Apple ID."
              : onlyActive && license === "free" ? "Приложение будет добавлено в покупки без скачивания."
              : "Если приложение платное, App Store спишет деньги с каждого выбранного Apple ID."}</p>}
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
          {phase === "choose" && eligible.length > 0 && <button className="btn-primary" disabled={!chosen.length}
            onClick={() => setPhase("confirm")}>Далее</button>}
          {phase === "confirm" && !!chosen.length && <button className="btn-primary" onClick={() => void purchase()}>{onlyActive ? "Купить" : "Переключить и купить"} · {chosen.length} Apple ID</button>}
        </footer>
      </div>
    </dialog>
  );
}
