import { command } from "./tauri";

/** Копия данных приложения в хранилище Signum (`store::BackupSummary`). */
export type AppDataBackup = {
  id: string;
  bundle_id: string;
  app_name?: string | null;
  app_version?: string | null;
  app_store_id?: string | null;
  created_at: number;
  total_bytes: number;
  file_count: number;
  /** "device" — снято с iPhone, "signumapp" — из файла Signum, "imazing" — из файла iMazing. */
  source: string;
  /** "rollback" — перед откатом версии, "manual" — вручную, "import" — импорт. */
  reason?: string | null;
  source_udid?: string | null;
  device_name?: string | null;
  device_model?: string | null;
  ios_version?: string | null;
  domains: string[];
  includes_ipa: boolean;
  notes: string[];
};

export type AppDataBackupList = {
  backups: AppDataBackup[];
  device_cache_bytes: number;
};

/** Сводка о файле .signumapp / .imazingapp до импорта (`archive::FileSummary`). */
export type AppDataFileSummary = {
  kind: "signumapp" | "imazing";
  encrypted: boolean;
  bundle_id?: string | null;
  app_name?: string | null;
  app_version?: string | null;
  created_at?: number | null;
  total_bytes: number;
  file_count: number;
  domains: string[];
  keychain_included: boolean;
  notes: string[];
};

export type AppDataProgress = {
  op_id: string;
  phase: string;
  percent: number;
  message: string;
};

export type DeviceBackupStatus = {
  udid: string;
  device_name?: string | null;
  will_encrypt: boolean;
};

export const APP_DATA_PROGRESS_EVENT = "app-data-progress";
export const APP_DATA_FILE_FILTER = [{ name: "Данные приложения", extensions: ["signumapp", "imazingapp"] }];
export const SIGNUMAPP_FILTER = [{ name: "Данные приложения Signum", extensions: ["signumapp"] }];
export const MIN_FILE_PASSWORD = 8;

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 Б";
  const units = ["Б", "КБ", "МБ", "ГБ", "ТБ"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const digits = value >= 100 || unit === 0 ? 0 : 1;
  return `${value.toFixed(digits).replace(".", ",")} ${units[unit]}`;
}

export function sourceLabel(backup: Pick<AppDataBackup, "source" | "reason">): string {
  if (backup.source === "imazing") return "Импорт из iMazing";
  if (backup.source === "signumapp") return "Импорт из файла";
  if (backup.reason === "rollback") return "Перед откатом версии";
  return "С iPhone";
}

export function newOperationId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `op-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function deviceBackupStatus(udid?: string | null): Promise<DeviceBackupStatus> {
  return command<DeviceBackupStatus>("get_app_data_backup_status", { udid: udid ?? null });
}

/** Файл, открытый двойным щелчком (ассоциация .signumapp / .signum). */
export function openedFileKind(path: string): "app-data" | "settings" | null {
  const lower = path.toLowerCase();
  if (lower.endsWith(".signumapp") || lower.endsWith(".imazingapp")) return "app-data";
  if (lower.endsWith(".signum")) return "settings";
  return null;
}
