import type { AppStoreVersion, PurchaseHistoryResult } from "../types";

export function validIosVersion(value?: string | null): value is string {
  return !!value && /^[1-9]\d{0,2}(?:\.\d{1,3}){0,2}$/.test(value.trim());
}

export function iosSupport(device?: string | null, minimum?: string | null): boolean | null {
  if (!validIosVersion(device) || !validIosVersion(minimum)) return null;
  const a = device.trim().split(".").map(Number);
  const b = minimum.trim().split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const delta = (a[i] ?? 0) - (b[i] ?? 0);
    if (delta) return delta > 0;
  }
  return true;
}

// App Store pages are ordered newest first, not by the marketing label.
export function newestCompatible(versions: AppStoreVersion[], device: string) {
  return versions.find(version => iosSupport(device, version.minIos) === true);
}

export function historyMatches(history: PurchaseHistoryResult | null, email: string, ids: string[]) {
  if (!history || history.email.trim().toLowerCase() !== email.trim().toLowerCase() || !ids.length) return false;
  const purchased = new Set(history.apps.map(app => app.adamId));
  return ids.every(id => /^\d+$/.test(id) && purchased.has(id));
}
