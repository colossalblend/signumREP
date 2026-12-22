import { History, KeyRound, LoaderCircle, ShieldCheck, TriangleAlert, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { deviceBackupStatus } from "../lib/appData";
import type { DeviceBackupStatus } from "../lib/appData";
import { formatMinIos } from "../lib/format";
import { command, errorMessage, logUi } from "../lib/tauri";
import type { AppStoreVersion } from "../types";
import SelectMenu from "./SelectMenu";
import ToggleSwitch from "./ToggleSwitch";

type Props = {
  appTitle: string;
  /** Версия на iPhone, если известна — чтобы не предлагать её же. */
  installedVersion?: string | null;
  fromCatalog?: boolean;
  versions: AppStoreVersion[];
  initialVersionId?: string | null;
  /** Параметры задачи установки для выбранной версии (как у «Установить»). */
  buildInput: (version: AppStoreVersion) => Record<string, unknown>;
  onClose: () => void;
  onQueued: (jobId: string) => void;
};

function versionLabel(version: AppStoreVersion): string {
  const name = version.version?.trim();
  return name ? `Версия ${name}` : `Сборка ${version.externalVersionId}`;
}

/**
 * «Откат версии»: выбор версии из уже загруженного списка и, по желанию,
 * сохранение данных (копия → установка поверх → возврат данных).
 * Пароль резервных копий iPhone уходит в Signum только в памяти.
 */
export default function RollbackDialog({ appTitle, installedVersion, fromCatalog = false, versions, initialVersionId, buildInput, onClose, onQueued }: Props) {
  const candidates = useMemo(() => {
    const older = versions.filter(v => !v.isLatest && (!installedVersion || v.version !== installedVersion));
    return older.length ? older : versions;
  }, [versions, installedVersion]);
  const [versionId, setVersionId] = useState(() => {
    const initial = candidates.find(v => v.externalVersionId === initialVersionId && !v.isLatest);
    return (initial ?? candidates[0])?.externalVersionId ?? "";
  });
  const [preserve, setPreserve] = useState(true);
  const [password, setPassword] = useState("");
  const [status, setStatus] = useState<DeviceBackupStatus | null>(null);
  const [statusError, setStatusError] = useState("");
  const [statusLoading, setStatusLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!preserve || status || statusLoading) return;
    let alive = true;
    setStatusLoading(true);
    setStatusError("");
    deviceBackupStatus()
      .then(result => { if (alive) setStatus(result); })
      .catch(e => { if (alive) setStatusError(errorMessage(e)); })
      .finally(() => { if (alive) setStatusLoading(false); });
    return () => { alive = false; };
    // Статус спрашиваем один раз за открытие окна.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preserve]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const chosen = candidates.find(v => v.externalVersionId === versionId) ?? null;
  const needsPassword = preserve && status?.will_encrypt === true;
  const ready = !!chosen && !busy && (!needsPassword || password.length > 0) && !(preserve && statusLoading);

  async function submit() {
    if (!chosen || !ready) return;
    logUi("нажал «Откатить»", `${appTitle} · ${chosen.version} · данные ${preserve ? "сохранить" : "не сохранять"}`);
    setBusy(true);
    setError("");
    try {
      const jobId = await command<string>("enqueue_catalog_rollback", {
        fromCatalog,
        input: buildInput(chosen),
        rollback: {
          preserve_data: preserve,
          backup_password: preserve && password ? password : null,
        },
      });
      setPassword("");
      onQueued(jobId);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-6 backdrop-blur-sm" onClick={() => !busy && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="rollback-title"
        className="panel w-full max-w-lg p-6 shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div id="rollback-title" className="flex items-center gap-2 text-base font-semibold text-slate-100">
              <History size={17} className="text-brand-300" />Откат версии
            </div>
            <div className="mt-1 truncate text-xs text-slate-400">
              {appTitle}{installedVersion ? ` · сейчас на iPhone ${installedVersion}` : ""}
            </div>
          </div>
          <button type="button" className="text-slate-500 hover:text-slate-200" onClick={onClose} disabled={busy} aria-label="Закрыть">
            <X size={16} />
          </button>
        </div>

        <div className="mt-5">
          <div className="mb-1.5 text-xs font-semibold text-slate-200">Версия</div>
          <SelectMenu
            value={versionId}
            onChange={setVersionId}
            aria-label="Версия для отката"
            options={candidates.map(v => ({
              value: v.externalVersionId,
              label: versionLabel(v),
              hint: [v.isLatest ? "Последняя" : "", formatMinIos(v.minIos) ?? ""].filter(Boolean).join(" · ") || undefined,
            }))}
          />
        </div>

        <div className="mt-4 rounded-xl border border-white/[0.08] p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-semibold text-slate-100">Сохранить данные приложения</div>
              <div className="mt-0.5 text-[11px] leading-4 text-slate-500">
                Копия → установка старой версии поверх → возврат данных
              </div>
            </div>
            <ToggleSwitch checked={preserve} onChange={setPreserve} disabled={busy} aria-label="Сохранить данные приложения" />
          </div>

          {preserve ? (
            <div className="mt-3 space-y-3">
              <ol className="list-decimal space-y-1 pl-5 text-[11px] leading-5 text-slate-400">
                <li>Signum сделает резервную копию iPhone и сохранит из неё данные приложения. Первая копия может занять долго и требует места на диске.</li>
                <li>Скачает и поставит выбранную версию поверх текущей — приложение не удаляется.</li>
                <li>Вернёт данные. iPhone перезагрузится.</li>
              </ol>
              {statusLoading && (
                <div className="flex items-center gap-2 text-[11px] text-slate-500">
                  <LoaderCircle size={13} className="animate-spin text-brand-300" />Проверяем настройки резервных копий iPhone…
                </div>
              )}
              {statusError && (
                <p className="text-[11px] leading-4 text-amber-200/80">
                  {statusError} Если на iPhone включено «Шифровать локальную копию», введите пароль копий ниже.
                </p>
              )}
              {(needsPassword || statusError) && (
                <label className="block">
                  <span className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-slate-300">
                    <KeyRound size={12} />Пароль резервных копий iPhone
                  </span>
                  <input
                    className="field w-full"
                    type="password"
                    autoComplete="off"
                    placeholder="Задавали в Finder / iTunes при включении шифрования"
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    onKeyDown={e => { if (e.key === "Enter") void submit(); }}
                  />
                  <span className="mt-1 block text-[10px] leading-4 text-slate-500">
                    Не код-пароль телефона и не пароль Apple ID. Signum держит его только в памяти до конца задачи.
                  </span>
                </label>
              )}
              {status && !status.will_encrypt && (
                <p className="flex items-center gap-1.5 text-[11px] text-emerald-300/90">
                  <ShieldCheck size={13} />Резервные копии этого iPhone без пароля — вводить ничего не нужно.
                </p>
              )}
              <div className="flex gap-2 rounded-lg border border-amber-400/20 bg-amber-400/[0.06] p-3 text-[11px] leading-4 text-amber-100/80">
                <TriangleAlert size={14} className="mt-0.5 shrink-0 text-amber-300" />
                <span>
                  Если iPhone откажет в восстановлении из‑за «Локатора», временно выключите «Найти iPhone».
                  Логины из связки ключей не переносятся — в некоторых приложениях придётся войти заново.
                </span>
              </div>
            </div>
          ) : (
            <div className="mt-3 flex gap-2 rounded-lg border border-amber-400/20 bg-amber-400/[0.06] p-3 text-[11px] leading-4 text-amber-100/80">
              <TriangleAlert size={14} className="mt-0.5 shrink-0 text-amber-300" />
              <span>
                Старая версия ставится поверх текущей, и iOS обычно оставляет данные. Но если новая версия уже
                изменила их формат, старая может работать с ошибками, а копии, из которой можно вернуть данные, не будет.
              </span>
            </div>
          )}
        </div>

        {error && <p role="alert" className="mt-3 whitespace-pre-line text-xs leading-5 text-rose-300">{error}</p>}

        <div className="mt-5 flex gap-2">
          <button type="button" className="btn-secondary flex-1" onClick={onClose} disabled={busy}>Отмена</button>
          <button type="button" className="btn-primary flex-1" disabled={!ready} onClick={() => void submit()}>
            {busy ? <LoaderCircle size={15} className="animate-spin" /> : <History size={15} />}
            {chosen ? `Откатить на ${chosen.version || chosen.externalVersionId}` : "Откатить"}
          </button>
        </div>
      </div>
    </div>
  );
}
