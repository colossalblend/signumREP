import { listen } from "@tauri-apps/api/event";
import { AlertTriangle, ArrowLeft, ArrowRight, ArrowRightLeft, CheckCircle2, ChevronDown, History, Info, ListChecks, ShoppingBag } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { command, errorMessage, type LicensePrefetchStatus } from "../lib/tauri";
import type { AppleAccountInfo } from "../types";
import { readAppleAuth } from "../lib/appleAccounts";
import { AccountIdentity } from "./DownloadAccount";
import Checkbox from "./Checkbox";
import { usePurchaseEvidence } from "../lib/usePurchaseEvidence";
import "./AccountActions.css";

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
  const chargeId = useId();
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

  useEffect(() => {
    const node = dialog.current;
    const option = phase === "choose" && node?.querySelector<HTMLButtonElement>('[role="checkbox"]:enabled');
    (option || node?.querySelector("h2"))?.focus();
  }, [phase]);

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

  const free = onlyActive && license === "free";
  const heading = {
    loading: "Покупка на Apple ID", choose: "Выберите Apple ID", confirm: "Подтвердите покупку",
    busy: "Покупка на Apple ID", done: "Итоги покупки",
  }[phase];
  return (
    <dialog ref={dialog} aria-label="Покупка на Apple ID" className="account-dialog"
      onCancel={event => { event.preventDefault(); close(); }}>
      <header className="account-heading">
        <span className="sg-emblem" aria-hidden>{phase === "done" ? <ListChecks size={20} /> : <ShoppingBag size={20} />}</span>
        <div className="min-w-0 flex-1">
          <h2 tabIndex={-1}>{heading}</h2>
          {items.length === 1 ? <p title={items[0].title}>{items[0].title}</p> : (
            <details>
              <summary>Приложений: {items.length} <ChevronDown size={14} aria-hidden /></summary>
              <ul tabIndex={0}>{items.map(item => <li key={item.appStoreId}>{item.title}</li>)}</ul>
            </details>
          )}
        </div>
      </header>
      {phase === "choose" && accounts.length > 0 && <div className="account-toolbar">
        <span aria-live="polite">{eligible.length ? `Выбрано: ${chosen.length} из ${Math.min(eligible.length, 20)}` : "Приложение уже в покупках"}</span>
        {eligible.length > 1 && eligible.length <= 20 && <button type="button"
          onClick={() => setEmails(chosen.length === eligible.length ? [] : eligible.map(a => a.email))}>
          {chosen.length === eligible.length ? "Снять все" : "Выбрать все"}
        </button>}
        {eligible.length > 20 && <span>До 20 Apple ID за раз</span>}
      </div>}
      <div key={phase} className={phase === "loading" ? "account-body" : "account-body sg-enter"}
        tabIndex={phase === "confirm" || phase === "done" ? 0 : undefined}>
        {error && <p role="alert" className="sg-note"><AlertTriangle size={16} aria-hidden />{error}</p>}
        {(phase === "loading" || busy) && <div role="status" className="account-progress sg-surface">
          {progress ? <>
            <AccountIdentity email={progress.email} detail={`Обработано: ${progress.completed} из ${progress.total}`} />
            {progress.total > 0 && <div className="account-meter" aria-hidden>
              <span style={{ transform: `scaleX(${progress.completed / progress.total})` }} />
            </div>}
          </> : busy ? `Покупаем на ${emails.length} Apple ID…` : "Загружаем Apple ID…"}
        </div>}
        {phase === "choose" && accounts.map(({ email, active }) => <Checkbox key={email} className="account-option sg-surface"
          checked={chosen.includes(email)} disabled={(active && currentOwned) || (chosen.length >= 20 && !chosen.includes(email))}
          label={<AccountIdentity email={email} current={active} detail={active && currentOwned ? "Уже куплено" : inHistory(email)
            ? <span className="account-ok"><History size={13} aria-hidden />В истории покупок</span>
            : "Покупка не подтверждена"} />}
          onChange={checked => setEmails(checked ? [...emails, email] : emails.filter(value => value !== email))} />)}
        {phase === "confirm" && <>
          {!chosen.length && <p role="status">Приложение уже в покупках.</p>}
          {!onlyActive && chosen.length > 0 && <p className="account-switch"><ArrowRightLeft size={16} aria-hidden />
            <span>Signum переключится на выбранные Apple ID и попробует вернуть исходный{activeEmail ? ` (${activeEmail})` : ""}.</span>
          </p>}
          <ul className="account-list sg-surface" aria-label="Выбранные Apple ID">
            {chosen.map(email => <li key={email}><AccountIdentity email={email} current={email === activeEmail} /></li>)}
          </ul>
        </>}
        {result && <div role="status" className="account-list sg-surface">
          {emails.map((email, index) => {
            const row = rows[index];
            const complete = row && row.ok === items.length && !row.failed.length;
            return <div key={email}>
              <AccountIdentity email={email} detail={<span className={complete ? "account-ok" : "account-warn"}>
                {complete ? <CheckCircle2 size={14} aria-hidden /> : <AlertTriangle size={14} aria-hidden />}
                {row ? `Куплено: ${row.ok} из ${items.length}` : "Пропущено"}
              </span>} />
              {row?.failed.map((reason, i) => <p key={i} className="account-error">Ошибка: {reason}</p>)}
              {row?.warnings.map((warning, i) => <p key={i} className="account-warn">Внимание: {warning}</p>)}
            </div>;
          })}
          {!error && <p>Активный Apple ID: <bdi>{result.restoredAccount}</bdi></p>}
        </div>}
      </div>
      {phase === "confirm" && !!chosen.length && <p id={chargeId} className={free ? "sg-note account-info" : "sg-note"}>
        {free ? <Info size={16} aria-hidden /> : <AlertTriangle size={16} aria-hidden />}
        {license === "paid" && chosen.includes(activeEmail ?? "")
          ? "Приложение платное. Деньги спишутся с выбранных Apple ID."
          : free ? "Приложение будет добавлено в покупки без скачивания."
          : "Если приложение платное, App Store спишет деньги с каждого выбранного Apple ID."}
      </p>}
      <footer className="account-actions">
        <button type="button" className="btn-secondary" disabled={busy}
          onClick={() => phase === "confirm" ? setPhase("choose") : close()}>
          {phase === "confirm" && <ArrowLeft size={16} aria-hidden />}{phase === "confirm" ? "Назад" : "Закрыть"}
        </button>
        {phase === "choose" && eligible.length > 0 && <button type="button" className="btn-primary" disabled={!chosen.length}
          onClick={() => setPhase("confirm")}>Далее <ArrowRight size={16} aria-hidden /></button>}
        {phase === "confirm" && !!chosen.length && <button type="button" className="btn-primary" aria-describedby={chargeId} onClick={() => void purchase()}>
          <ShoppingBag size={16} aria-hidden />{onlyActive ? "Купить" : "Переключить и купить"} · {chosen.length} Apple ID
        </button>}
      </footer>
    </dialog>
  );
}
