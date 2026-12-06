import { open, save as saveFileDialog } from "@tauri-apps/plugin-dialog";
import { Download, LoaderCircle, ShieldAlert, Upload, X } from "lucide-react";
import { useEffect, useState } from "react";
import { command, errorMessage } from "../lib/tauri";

/** Что лежит в файле `.signum` — ответ export/inspect/import. */
type SignumFileSummary = {
  createdAt: number;
  appVersion: string;
  sourceOs: string;
  accounts: string[];
  activeAccount: string | null;
  sessionFiles: number;
  savedSessions: number;
  historyAccounts: number;
  certificates: number;
  hasKeychainPassphrase: boolean;
  keychainMode: string;
};

const MIN_PASSWORD = 8;
const SIGNUM_FILTER = [{ name: "Signum", extensions: ["signum"] }];

/** Грубая оценка стойкости пароля: длина и разнообразие символов. */
function passwordStrength(value: string): { score: number; label: string; color: string } {
  if (!value) return { score: 0, label: "", color: "bg-white/10" };
  let classes = 0;
  if (/[a-zа-яё]/.test(value)) classes++;
  if (/[A-ZА-ЯЁ]/.test(value)) classes++;
  if (/\d/.test(value)) classes++;
  if (/[^A-Za-zА-Яа-яЁё0-9]/.test(value)) classes++;
  const length = [...value].length;
  let score = 0;
  if (length >= MIN_PASSWORD) score = 1;
  if (length >= 10 && classes >= 2) score = 2;
  if (length >= 12 && classes >= 3) score = 3;
  if (length >= 16 && classes >= 3) score = 4;
  if (length < MIN_PASSWORD) return { score: 0, label: `Слишком короткий — нужно не меньше ${MIN_PASSWORD} символов`, color: "bg-rose-400" };
  return [
    { score: 0, label: "", color: "bg-white/10" },
    { score: 1, label: "Слабый — добавьте длины, цифр и знаков", color: "bg-rose-400" },
    { score: 2, label: "Средний", color: "bg-amber-400" },
    { score: 3, label: "Хороший", color: "bg-emerald-400" },
    { score: 4, label: "Сильный", color: "bg-emerald-400" },
  ][score];
}

function accountsLabel(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} аккаунт`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} аккаунта`;
  return `${count} аккаунтов`;
}

function describe(summary: SignumFileSummary): string[] {
  const lines = [`Apple ID: ${accountsLabel(summary.accounts.length)}${summary.accounts.length ? ` (${summary.accounts.join(", ")})` : ""}`];
  if (summary.activeAccount) lines.push(`Выбранный аккаунт: ${summary.activeAccount}`);
  lines.push("Настройки приложения (папки, прокси, оформление, способ установки и др.)");
  if (summary.sessionFiles > 0 || summary.savedSessions > 0) {
    lines.push(`Сохранённые входы: ${summary.savedSessions}, ключ входа ${summary.hasKeychainPassphrase || summary.keychainMode === "custom" ? "есть" : "не найден"}`);
  }
  if (summary.historyAccounts > 0) lines.push(`Данные истории покупок: ${accountsLabel(summary.historyAccounts)}`);
  if (summary.certificates > 0) lines.push(`Сертификаты подписи: ${summary.certificates}`);
  if (summary.createdAt) {
    lines.push(`Создан: ${new Date(summary.createdAt * 1000).toLocaleString("ru-RU")} · Signum ${summary.appVersion} · ${summary.sourceOs}`);
  }
  return lines;
}

type Mode =
  | { kind: "idle" }
  | { kind: "export" }
  | { kind: "import"; path: string; summary: SignumFileSummary | null };

type Props = {
  disabled?: boolean;
  /** Файл .signum, открытый двойным щелчком: сразу показываем импорт. */
  importPath?: string | null;
  onImportPathHandled?: () => void;
};

export default function SettingsTransfer({ disabled, importPath, onImportPathHandled }: Props) {
  const [mode, setMode] = useState<Mode>({ kind: "idle" });
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  useEffect(() => {
    if (!importPath) return;
    setDone("");
    setError("");
    setPassword("");
    setRepeat("");
    setMode({ kind: "import", path: importPath, summary: null });
    onImportPathHandled?.();
    window.setTimeout(() => document.getElementById("settings-transfer")?.scrollIntoView({ block: "center", behavior: "smooth" }), 50);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [importPath]);

  const reset = () => {
    setMode({ kind: "idle" });
    setPassword("");
    setRepeat("");
    setError("");
  };

  const strength = passwordStrength(password);
  const exportReady = [...password].length >= MIN_PASSWORD && password === repeat;

  const runExport = async () => {
    if (!exportReady) return;
    setError("");
    const stamp = new Date().toISOString().slice(0, 10);
    const path = await saveFileDialog({ defaultPath: `signum-${stamp}.signum`, filters: SIGNUM_FILTER });
    if (!path) return;
    setWorking(true);
    try {
      const summary = await command<SignumFileSummary>("export_signum_settings", { path, password });
      reset();
      setDone(`Файл сохранён: ${accountsLabel(summary.accounts.length)} и настройки. Храните его как пароль от Apple ID.`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setWorking(false);
    }
  };

  const pickImportFile = async () => {
    setDone("");
    setError("");
    const picked = await open({ multiple: false, directory: false, filters: SIGNUM_FILTER });
    const path = Array.isArray(picked) ? picked[0] : picked;
    if (!path) return;
    setPassword("");
    setRepeat("");
    setMode({ kind: "import", path, summary: null });
  };

  const inspect = async () => {
    if (mode.kind !== "import" || !password) return;
    setWorking(true);
    setError("");
    try {
      const summary = await command<SignumFileSummary>("inspect_signum_file", { path: mode.path, password });
      setMode({ ...mode, summary });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setWorking(false);
    }
  };

  const runImport = async () => {
    if (mode.kind !== "import" || !mode.summary) return;
    if (!window.confirm("Заменить текущие настройки и аккаунты?")) return;
    setWorking(true);
    setError("");
    try {
      await command<SignumFileSummary>("import_signum_settings", { path: mode.path, password });
      reset();
      setDone("Настройки и аккаунты перенесены. Signum перезагрузит окно.");
      // Настройки, тема, аккаунт и сессии читаются при запуске интерфейса —
      // проще и надёжнее перечитать всё разом.
      window.setTimeout(() => window.location.reload(), 900);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setWorking(false);
    }
  };

  return (
    <div id="settings-transfer" className="mt-4">
      <div className="flex items-start gap-3 rounded-xl border border-amber-400/20 bg-amber-400/[0.06] p-4">
        <ShieldAlert size={18} className="mt-0.5 shrink-0 text-amber-300" />
        <p className="text-[11px] leading-5 text-amber-100/80">
          Файл содержит входы во все Apple ID, ключ сохранённого входа, пароли истории покупок и настройки.
          С ним и паролем к файлу можно войти в ваши Apple ID без кода подтверждения. Не пересылайте его
          и удалите после переноса.
        </p>
      </div>

      {mode.kind === "idle" && (
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            className="btn-secondary flex-1"
            disabled={disabled || working}
            onClick={() => {
              setDone("");
              setError("");
              setMode({ kind: "export" });
            }}
          >
            <Download size={15} />
            Экспорт настроек
          </button>
          <button type="button" className="btn-secondary flex-1" disabled={disabled || working} onClick={() => void pickImportFile()}>
            <Upload size={15} />
            Импорт настроек
          </button>
        </div>
      )}

      {mode.kind === "export" && (
        <div className="mt-3 rounded-xl border border-white/[0.06] bg-black/10 p-4">
          <div className="flex items-center justify-between">
            <div className="text-xs font-semibold text-slate-100">Пароль к файлу</div>
            <button type="button" className="text-slate-500 hover:text-slate-300" onClick={reset} disabled={working} title="Отмена">
              <X size={15} />
            </button>
          </div>
          <p className="mt-1 text-[11px] leading-4 text-slate-500">
            Файл будет зашифрован этим паролем. Его спросят при импорте; восстановить пароль нельзя.
          </p>
          <input
            className="field mt-3"
            type="password"
            autoComplete="new-password"
            placeholder={`Пароль (не меньше ${MIN_PASSWORD} символов)`}
            value={password}
            onChange={e => setPassword(e.target.value)}
          />
          {password && (
            <div className="mt-2">
              <div className="flex gap-1">
                {[1, 2, 3, 4].map(step => (
                  <div key={step} className={`h-1 flex-1 rounded-full ${strength.score >= step ? strength.color : "bg-white/10"}`} />
                ))}
              </div>
              <div className="mt-1 text-[10px] text-slate-500">{strength.label}</div>
            </div>
          )}
          <input
            className="field mt-3"
            type="password"
            autoComplete="new-password"
            placeholder="Повторите пароль"
            value={repeat}
            onChange={e => setRepeat(e.target.value)}
            onKeyDown={e => {
              if (e.key === "Enter") void runExport();
            }}
          />
          {repeat && password !== repeat && <div className="mt-1 text-[10px] text-rose-300">Пароли не совпадают</div>}
          <button type="button" className="btn-primary mt-3 w-full" disabled={!exportReady || working} onClick={() => void runExport()}>
            {working ? <LoaderCircle size={15} className="animate-spin" /> : <Download size={15} />}
            {working ? "Шифруем…" : "Сохранить файл .signum"}
          </button>
        </div>
      )}

      {mode.kind === "import" && (
        <div className="mt-3 rounded-xl border border-white/[0.06] bg-black/10 p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 truncate text-xs font-semibold text-slate-100" title={mode.path}>
              {mode.path.split(/[\\/]/).pop()}
            </div>
            <button type="button" className="shrink-0 text-slate-500 hover:text-slate-300" onClick={reset} disabled={working} title="Отмена">
              <X size={15} />
            </button>
          </div>
          {!mode.summary ? (
            <>
              <input
                className="field mt-3"
                type="password"
                autoComplete="current-password"
                placeholder="Пароль к файлу"
                value={password}
                onChange={e => setPassword(e.target.value)}
                onKeyDown={e => {
                  if (e.key === "Enter") void inspect();
                }}
              />
              <button type="button" className="btn-primary mt-3 w-full" disabled={!password || working} onClick={() => void inspect()}>
                {working ? <LoaderCircle size={15} className="animate-spin" /> : <Upload size={15} />}
                {working ? "Проверяем…" : "Открыть"}
              </button>
            </>
          ) : (
            <>
              <ul className="mt-3 space-y-1 text-[11px] leading-5 text-slate-400">
                {describe(mode.summary).map(line => (
                  <li key={line}>• {line}</li>
                ))}
              </ul>
              <p className="mt-3 text-[11px] leading-4 text-amber-200/80">
                Текущие настройки и аккаунты на этом компьютере будут заменены содержимым файла.
              </p>
              <button type="button" className="btn-primary mt-3 w-full" disabled={working || disabled} onClick={() => void runImport()}>
                {working ? <LoaderCircle size={15} className="animate-spin" /> : <Upload size={15} />}
                {working ? "Переносим…" : "Заменить и перенести"}
              </button>
            </>
          )}
        </div>
      )}

      {error && <div className="mt-3 rounded-xl border border-rose-400/20 bg-rose-400/[0.06] p-3 text-[11px] text-rose-200">{error}</div>}
      {done && <div className="mt-3 rounded-xl border border-emerald-400/20 bg-emerald-400/[0.06] p-3 text-[11px] text-emerald-200">{done}</div>}
    </div>
  );
}
