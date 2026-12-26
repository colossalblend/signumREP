import { ArrowDown, ArrowLeft, ArrowRight, ArrowRightLeft, Download, History, Info } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { profileName, readAppleAuth } from "../lib/appleAccounts";
import { AppleAvatar } from "./AppleProfile";
import { usePurchaseEvidence } from "../lib/usePurchaseEvidence";
import type { AppleAccountInfo } from "../types";
import "./AccountActions.css";

export function AccountIdentity({ email, current, detail }: { email: string; current?: boolean; detail?: ReactNode }) {
  const name = profileName(email);
  return (
    <span className="account-identity">
      <AppleAvatar email={email} />
      <span className="account-address">
        {name && <bdi>{name}</bdi>}
        <bdi dir="ltr">{email}</bdi>
        {(current || detail) && <span className="account-detail">
          {current && <span className="sg-chip">Текущий</span>}
          {detail}
        </span>}
      </span>
    </span>
  );
}

/** Resolve the choice once, before queueing. Batch downloads share it. */
export function useDownloadAccount() {
  const [accounts, setAccounts] = useState<AppleAccountInfo[]>([]);
  const [selected, setSelected] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [target, setTarget] = useState<{ id?: string; owned?: boolean }>({});
  const original = useRef("");
  const inHistory = usePurchaseEvidence(accounts, target.id ? [target.id] : []);
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef<((email: string | null) => void) | null>(null);
  const alive = useRef(true);
  const finish = (email: string | null) => {
    dialog.current?.close();
    pending.current?.(email);
    pending.current = null;
    setAccounts([]);
  };
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; pending.current?.(null); pending.current = null; };
  }, []);
  useEffect(() => { if (accounts.length) dialog.current?.showModal(); }, [accounts]);
  useEffect(() => {
    dialog.current?.querySelector<HTMLElement>(confirm ? "h2" : "input:checked")?.focus();
  }, [accounts, confirm]);

  async function choose(app: { id?: string; owned?: boolean } = {}) {
    const auth = await readAppleAuth(true);
    if (!alive.current || pending.current) return null;
    const active = auth.accounts.find(a => a.active)?.email ?? auth.email;
    if (!auth.authenticated || !active) throw new Error("Войдите в Apple ID для скачивания.");
    const ready = auth.accounts.filter(a => a.email === active || a.session_saved);
    original.current = active;
    if (!ready.some(account => account.email !== active)) return active;
    if (!ready.some(account => account.email === active)) throw new Error("Не удалось подтвердить текущий Apple ID. Обновите список аккаунтов.");
    setConfirm(false);
    setTarget(app);
    setSelected(active);
    setAccounts(ready);
    return new Promise<string | null>(resolve => { pending.current = resolve; });
  }

  const switching = selected !== original.current;
  const picker = accounts.length ? (
    <dialog ref={dialog} aria-label="Apple ID для скачивания" className="account-dialog"
      onMouseDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); finish(null); }}>
      <header className="account-heading">
        <span className="sg-emblem" aria-hidden>{confirm ? <ArrowRightLeft size={20} /> : <Download size={20} />}</span>
        <h2 tabIndex={-1}>{confirm ? "Переключить Apple ID?" : "С какого Apple ID скачать?"}</h2>
      </header>
      {confirm ? <div key="confirm" className="account-body sg-enter" role="status" tabIndex={0}>
        <div className="account-route sg-surface">
          <AccountIdentity email={original.current} detail="Текущий Apple ID" />
          <ArrowDown size={16} aria-hidden />
          <AccountIdentity email={selected} detail="Для скачивания" />
        </div>
        <p>После загрузки Signum попробует вернуть текущий Apple ID.</p>
        {target.id && <p className="sg-note account-info"><Info size={16} aria-hidden />{inHistory(selected)
          ? "Есть в истории покупок. Доступность выбранной версии проверит App Store."
          : "Покупка не подтверждена. Выбранная версия может быть недоступна."}</p>}
      </div> : <div className="account-body" role="radiogroup" aria-label="Apple ID для скачивания">
        {accounts.map(({ email }) => {
          const current = email === original.current;
          const owned = current && target.owned;
          return <label key={email} className="account-option sg-surface">
            <AccountIdentity email={email} current={current} detail={target.id && (owned || inHistory(email)
              ? <span className="account-ok"><History size={13} aria-hidden />{owned ? "Есть в покупках" : "Есть в истории покупок"}</span>
              : "Покупка не подтверждена")} />
            <input type="radio" name="download-account" value={email} checked={selected === email} onChange={() => setSelected(email)} />
          </label>;
        })}
      </div>}
      <footer className="account-actions">
        <button type="button" className="btn-secondary" onClick={() => confirm ? setConfirm(false) : finish(null)}>
          {confirm && <ArrowLeft size={16} aria-hidden />}{confirm ? "Назад" : "Отмена"}
        </button>
        <button key={String(confirm)} type="button" className="btn-primary" onClick={() => switching && !confirm ? setConfirm(true) : finish(selected)}>
          {switching && !confirm ? <>Далее <ArrowRight size={16} aria-hidden /></> : <><Download size={16} aria-hidden />{confirm ? "Переключить и скачать" : "Скачать"}</>}
        </button>
      </footer>
    </dialog>
  ) : null;
  return { choose, picker, isOriginal: (email: string) => email === original.current };
}
