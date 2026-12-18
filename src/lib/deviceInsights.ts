import type { AppStoreVersion, CatalogInstallOffer, InstalledApp } from "../types";

export type DeviceRelease = InstalledApp & { marketing_version?: string | null };

function bundle(value?: string) {
  const id = value?.trim().toLowerCase();
  return id && !id.startsWith("app.store.") && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(id) ? id : null;
}

function storeId(value?: string | null) {
  const id = value?.trim();
  return id && /^[1-9]\d*$/.test(id) ? id : null;
}

export function installedRelease(apps: DeviceRelease[], offer: Pick<CatalogInstallOffer, "bundle_id" | "app_store_id">) {
  const key = bundle(offer.bundle_id);
  const adam = storeId(offer.app_store_id);
  const matches = apps.filter(app => {
    if (app.is_placeholder || !bundle(app.bundle_id)) return false;
    const id = storeId(app.app_store_id);
    if (key) return key === bundle(app.bundle_id) && (!id || !adam || id === adam);
    return !!adam && id === adam;
  });
  return matches.length === 1 ? matches[0].marketing_version?.trim() || null : null;
}

export function availableRelease(version: string, chosen: Pick<AppStoreVersion, "version" | "externalVersionId"> | null) {
  const value = (chosen ? chosen.version : version)?.trim();
  return value && value !== chosen?.externalVersionId?.trim() && !/^\d{8,}$/.test(value) ? value : null;
}

export function compareReleases(installed: string, available: string) {
  const parts = (s: string) => /^\d+(?:\.\d+)*$/.test(s) ? s.split(".").map(n => n.replace(/^0+(?=\d)/, "")) : null;
  const left = parts(installed);
  const right = parts(available);
  if (!left || !right) return null;
  for (let i = 0; i < Math.max(left.length, right.length); ++i) {
    const a = left[i] ?? "0";
    const b = right[i] ?? "0";
    if (a !== b) return a.length === b.length ? (a < b ? -1 : 1) : Math.sign(a.length - b.length);
  }
  return 0;
}

export function storageUsage(data?: { total: number; free: number } | null) {
  if (!data || !Number.isSafeInteger(data.total) || !Number.isSafeInteger(data.free)
    || data.total <= 0 || data.free < 0 || data.free > data.total) return null;
  return { ...data, used: data.total - data.free };
}

export function gigabytes(bytes: number) {
  if (bytes > 0 && bytes < 100_000_000) return "< 0,1 ГБ";
  return `${(bytes / 1e9).toLocaleString("ru", { maximumFractionDigits: 1 })} ГБ`;
}
