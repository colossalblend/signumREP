import { Check, Download, FileArchive, FolderOpen, LoaderCircle, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { formatBytes } from "../lib/appData";
import { alreadyActive, command, errorMessage } from "../lib/tauri";
import CachedImage from "./CachedImage";
import "./ExistingExport.css";

type ExistingFile = {
  filename: string; folder: string; version: string; bytes: number;
  versionConfirmed: boolean; otherAccount: boolean;
};
type Prompt = { file: ExistingFile; title: string; icon?: string };

/** A skipped export never creates a job or redirects to the queue. */
export function useCatalogExport() {
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const pending = useRef<((download: boolean) => void) | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; pending.current?.(false); pending.current = null; };
  }, []);

  function finish(download: boolean) {
    const resolve = pending.current;
    pending.current = null;
    setPrompt(null);
    resolve?.(download);
  }

  async function enqueue(input: { title: string; [key: string]: unknown }, icon?: string) {
    if (!alive.current || pending.current) return false;
    if (await alreadyActive({ input })) return false;
    const file = await command<ExistingFile | null>("find_existing_export", { input });
    if (!alive.current || pending.current) return false;
    if (file) {
      const again = await new Promise<boolean>(resolve => {
        pending.current = resolve;
        setPrompt({ file, title: input.title, icon });
      });
      if (!again || !alive.current) return false;
    }
    return !!await command<string>("enqueue_catalog_export", { input });
  }

  return { enqueue, dialog: prompt && createPortal(<ExistingExportDialog key={prompt.file.filename} {...prompt} onChoice={finish} />, document.body) };
}

function ExistingExportDialog({ file, title, icon, onChoice }: Prompt & { onChoice: (download: boolean) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const closing = useRef(false);
  const [brokenIcon, setBrokenIcon] = useState(false);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    keep.current?.focus({ preventScroll: true });
    return () => node.close();
  }, []);

  async function choose(download: boolean) {
    const node = dialog.current;
    if (closing.current || !node) return;
    closing.current = true;
    node.dataset.closing = "true";
    await Promise.allSettled(node.getAnimations().map(animation => animation.finished));
    if (!node.isConnected) return;
    node.close();
    onChoice(download);
  }

  async function openFolder() {
    setError("");
    setOpening(true);
    try { await command<void>("open_exports_folder"); }
    catch (e) { setError(errorMessage(e)); }
    finally { setOpening(false); }
  }

  return (
    <dialog ref={dialog} aria-modal="true" aria-labelledby="export-title" aria-describedby="export-description"
      className="existing-export fixed inset-0 m-auto max-h-[90vh] w-[min(29rem,92vw)] overflow-y-auto rounded-overlay border border-subtle bg-[var(--surface-dialog)] p-0 text-theme shadow-dialog"
      onCancel={event => { event.preventDefault(); void choose(false); }}
      onKeyDown={event => event.stopPropagation()} onMouseDown={event => event.stopPropagation()}>
      <div className="p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="relative grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-brand-500/10 text-accent-text" aria-hidden="true">
            {icon && !brokenIcon ? <CachedImage src={icon} alt="" onError={() => setBrokenIcon(true)} className="h-14 w-14 rounded-2xl object-cover" /> : <FileArchive size={28} />}
            <span className="existing-export-check absolute -bottom-1 -right-1 grid h-6 w-6 place-items-center rounded-full bg-brand-gradient text-on-accent ring-[3px] ring-[var(--surface-dialog)]"><Check size={14} strokeWidth={3} /></span>
          </div>
          <button type="button" className="-mr-1 -mt-1 grid h-8 w-8 place-items-center rounded-full text-muted transition hover:bg-brand-500/10 hover:text-theme" aria-label="Закрыть без скачивания" onClick={() => void choose(false)}><X size={18} /></button>
        </div>
        <h2 id="export-title" className="mt-4 text-xl font-bold tracking-tight">{file.versionConfirmed ? "Эта версия уже скачана" : "В папке есть копия приложения"}</h2>
        <p id="export-description" className="mt-2 break-words text-sm leading-5 text-muted">
          «{title}» версии <bdi className="font-semibold text-theme">{file.version}</bdi> уже в папке экспорта.
          {!file.versionConfirmed && " Совпадение сборки подтвердить не удалось."} Скачать ещё раз?
        </p>
        <div className="existing-export-file mt-5 rounded-card border border-subtle bg-brand-500/5 p-4">
          <div className="flex items-center gap-3">
            <FileArchive size={20} aria-hidden="true" className="shrink-0 text-accent-text" />
            <bdi className="min-w-0 flex-1 select-text break-all text-sm font-semibold">{file.filename}</bdi>
            <span className="shrink-0 text-xs tabular-nums text-muted">{formatBytes(file.bytes)}</span>
          </div>
          <button type="button" disabled={opening} onClick={() => void openFolder()} title="Открыть папку экспорта"
            className="mt-3 flex w-full items-center gap-2 border-t border-subtle pt-3 text-left text-xs leading-5 text-muted transition hover:text-theme disabled:opacity-60">
            {opening ? <LoaderCircle size={16} className="shrink-0 motion-safe:animate-spin" /> : <FolderOpen size={16} className="shrink-0" />}
            <span className="sr-only">Открыть папку </span><bdi className="break-all">{file.folder}</bdi>
          </button>
        </div>
        {error && <p role="alert" className="mt-2 text-xs text-rose-400">{error}</p>}
        <p className="mt-3 text-xs leading-5 text-muted">{file.otherAccount && "Файл скачан с другого Apple ID. "}Новая копия сохранится отдельно. Исходный файл останется без изменений.</p>
      </div>
      <footer className="flex flex-wrap gap-3 border-t border-subtle px-6 py-4">
        <button ref={keep} type="button" className="btn-secondary flex-auto" onClick={() => void choose(false)}>Не скачивать</button>
        <button type="button" className="btn-primary flex-auto" onClick={() => void choose(true)}><Download size={16} />Скачать ещё раз</button>
      </footer>
    </dialog>
  );
}
