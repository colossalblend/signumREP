import { useCallback, useEffect, useState } from "react";
import { ArrowRightLeft, LoaderCircle } from "lucide-react";
import { command, errorMessage, logUi } from "../lib/tauri";

/** Аккаунт IPA Downloader, найденный в общем ~/.ipatool (engine_home.rs). */
type DownloaderAccount = {
  id: string;
  email: string;
  name?: string | null;
  activeInDownloader: boolean;
  inSignum: boolean;
};

type Props = {
  /** Пока идёт любая другая операция со входом, перенос недоступен. */
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
  onImported: (email: string) => Promise<void> | void;
  onError: (message: string) => void;
};

/**
 * Перенос входа из IPA Downloader. Сессия копируется: в IPA Downloader аккаунт
 * остаётся рабочим, а в Signum становится активным без повторного ввода пароля
 * и кода 2FA.
 */
export default function IpaDownloaderImport({ disabled, onBusyChange, onImported, onError }: Props) {
  const [accounts, setAccounts] = useState<DownloaderAccount[]>([]);
  const [importingId, setImportingId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setAccounts(await command<DownloaderAccount[]>("list_ipa_downloader_accounts"));
    } catch {
      // Нет IPA Downloader или папку не прочитать — блок просто не показываем.
      setAccounts([]);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function importAccount(account: DownloaderAccount) {
    logUi("перенос аккаунта из IPA Downloader");
    setImportingId(account.id);
    onBusyChange(true);
    try {
      const email = await command<string>("import_ipa_downloader_account", { input: { id: account.id } });
      await onImported(email);
      await refresh();
    } catch (e) {
      onError(errorMessage(e));
    } finally {
      setImportingId(null);
      onBusyChange(false);
    }
  }

  if (accounts.length === 0) return null;

  return (
    <section className="panel mt-6 p-6">
      <div className="flex items-start gap-3">
        <div className="rounded-xl bg-sky-500/15 p-3 text-sky-300">
          <ArrowRightLeft size={20} />
        </div>
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-slate-100">Аккаунты из IPA Downloader</h2>
          <p className="mt-1 text-xs leading-5 text-slate-500">
            Вход переносится без пароля и кода. В IPA Downloader аккаунт останется и продолжит работать.
          </p>
        </div>
      </div>
      <div className="mt-4 space-y-2">
        {accounts.map(account => (
          <div
            key={account.id || "__active__"}
            className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-black/15 px-3.5 py-3"
          >
            <div className="min-w-0">
              <div className="truncate text-sm font-medium text-slate-200">{account.email}</div>
              <div className="mt-0.5 text-[11px] text-slate-600">
                {[
                  account.name,
                  account.activeInDownloader ? "активный в IPA Downloader" : "сохранён в IPA Downloader",
                  account.inSignum ? "уже есть в Signum — сессия обновится" : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
            </div>
            <button
              type="button"
              disabled={disabled || importingId !== null}
              onClick={() => void importAccount(account)}
              className="btn-secondary shrink-0 px-2.5 py-1.5 text-[11px]"
            >
              {importingId === account.id ? <LoaderCircle className="animate-spin" size={14} /> : null}
              Перенести в Signum
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}
