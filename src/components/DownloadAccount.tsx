import { Check, Download } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { profileName, readAppleAuth } from "../lib/appleAccounts";
import { AppleAvatar } from "./AppleProfile";
import { usePurchaseEvidence } from "../lib/usePurchaseEvidence";
import type { AppleAccountInfo } from "../types";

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

  const picker = accounts.length ? (
    <dialog ref={dialog} aria-label="Apple ID для скачивания" className="fixed inset-0 m-auto max-h-[85vh] w-[min(26rem,92vw)] rounded-2xl bg-[var(--surface-dialog)] p-5 text-theme shadow-dialog backdrop:bg-black/60"
      onMouseDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); finish(null); }}>
      <h2 className="text-base font-bold">{confirm ? "Переключить Apple ID для скачивания?" : "С какого Apple ID скачать?"}</h2>
      {confirm ? <div role="status" className="my-4 space-y-2 break-all text-sm">
        <p>Текущий: {original.current}</p><p>Для скачивания: <strong>{selected}</strong></p>
        <p className="text-xs text-muted">После загрузки Signum попробует вернуть текущий Apple ID.</p>
        {target.id && <p className="text-xs text-muted">{inHistory(selected) ? "Есть в истории покупок. Доступность выбранной версии проверит App Store." : "Покупка не подтверждена. Выбранная версия может быть недоступна."}</p>}
      </div> : <div className="my-4 max-h-[52vh] space-y-1.5 overflow-y-auto">
        {accounts.map(({ email }) => <label key={email} className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 focus-within:ring-2 focus-within:ring-brand-400 ${selected === email ? 'border-brand-400/50 bg-brand-500/10' : 'border-transparent hover:bg-brand-400/10'}`}>
          <input className="sr-only" type="radio" name="download-account" value={email} checked={selected === email} onChange={() => setSelected(email)} />
          <AppleAvatar email={email} />
          <span className="min-w-0 flex-1 truncate text-sm" title={email}>
            {profileName(email) && <bdi className="block truncate font-medium">{profileName(email)}</bdi>}
            <span className="block truncate">{email}</span>
            {target.id && <small className="block text-muted">{email === original.current && target.owned ? "Есть в покупках" : inHistory(email) ? "Есть в истории покупок" : "Покупка не подтверждена"}</small>}
          </span>
          {email === original.current && <small className="text-muted">Текущий</small>}
          {selected === email && <Check size={16} className="shrink-0 text-brand-400" />}
        </label>)}
      </div>}
      <footer className="flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={() => confirm ? setConfirm(false) : finish(null)}>{confirm ? "Назад" : "Отмена"}</button>
        <button key={String(confirm)} type="button" className="btn-primary" onClick={() => selected !== original.current && !confirm ? setConfirm(true) : finish(selected)}>
          <Download size={15} />{confirm ? "Переключить и скачать" : selected === original.current ? "Скачать" : "Далее"}</button>
      </footer>
    </dialog>
  ) : null;
  return { choose, picker, isOriginal: (email: string) => email === original.current };
}
