import { Check, Download } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { profileName, readAppleAuth } from "../lib/appleAccounts";
import { AppleAvatar } from "./AppleProfile";
import type { AppleAccountInfo } from "../types";

/** Resolve the choice once, before queueing. Batch downloads share it. */
export function useDownloadAccount() {
  const [accounts, setAccounts] = useState<AppleAccountInfo[]>([]);
  const [selected, setSelected] = useState("");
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

  async function choose() {
    const auth = await readAppleAuth();
    if (!alive.current || pending.current) return null;
    const ready = auth.accounts.filter(a => a.active || a.session_saved);
    const active = ready.find(a => a.active)?.email ?? auth.email;
    if (!auth.authenticated || !active) throw new Error("Войдите в Apple ID для скачивания.");
    if (ready.length < 2) return active;
    setSelected(active);
    setAccounts(ready);
    return new Promise<string | null>(resolve => { pending.current = resolve; });
  }

  const picker = accounts.length ? (
    <dialog ref={dialog} aria-label="Apple ID для скачивания" className="fixed inset-0 m-auto max-h-[85vh] w-[min(26rem,92vw)] rounded-2xl bg-[var(--surface-dialog)] p-5 text-theme shadow-dialog backdrop:bg-black/60"
      onMouseDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); finish(null); }}>
      <h2 className="text-base font-bold">С какого Apple ID скачать?</h2>
      <div className="my-4 max-h-[52vh] space-y-1.5 overflow-y-auto">
        {accounts.map(({ email, active }) => <label key={email} className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 focus-within:ring-2 focus-within:ring-brand-400 ${selected === email ? 'border-brand-400/50 bg-brand-500/10' : 'border-transparent hover:bg-brand-400/10'}`}>
          <input className="sr-only" type="radio" name="download-account" value={email} checked={selected === email} onChange={() => setSelected(email)} />
          <AppleAvatar email={email} />
          <span className="min-w-0 flex-1 truncate text-sm" title={email}>
            {profileName(email) && <bdi className="block truncate font-medium">{profileName(email)}</bdi>}
            <span className="block truncate">{email}</span>
          </span>
          {active && <small className="text-muted">Текущий</small>}
          {selected === email && <Check size={16} className="shrink-0 text-brand-400" />}
        </label>)}
      </div>
      <footer className="flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={() => finish(null)}>Отмена</button>
        <button type="button" className="btn-primary" onClick={() => finish(selected)}><Download size={15} />Скачать</button>
      </footer>
    </dialog>
  ) : null;
  return { choose, picker };
}
