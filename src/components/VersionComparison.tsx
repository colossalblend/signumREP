import { useEffect, useState } from "react";
import { availableRelease, compareReleases, installedRelease, type DeviceRelease } from "../lib/deviceInsights";
import { catalogCommand } from "../lib/catalogRequest";
import type { AppStoreVersion, CatalogInstallOffer } from "../types";

type Props = { udid?: string; offer: CatalogInstallOffer; chosen: AppStoreVersion | null };

export default function VersionComparison({ udid, offer, chosen }: Props) {
  const [snapshot, setSnapshot] = useState<{ udid: string; apps: DeviceRelease[] }>();
  const available = availableRelease(offer.version, chosen);
  const enabled = !!available && !!(offer.bundle_id || offer.app_store_id) && !offer.installed_on_device;
  useEffect(() => {
    if (!enabled || !udid || udid.startsWith("demo")) return;
    const request = new AbortController();
    void catalogCommand<DeviceRelease[] | null>("catalog_installed_apps", { udid }, request.signal).then(apps => {
      setSnapshot(apps ? { udid, apps } : undefined);
    }, () => { if (!request.signal.aborted) setSnapshot(undefined); });
    return () => request.abort();
  }, [udid, enabled]);

  const installed = offer.installed_on_device ? offer.installed_version?.trim()
    : snapshot && snapshot.udid === udid ? installedRelease(snapshot.apps, offer) : null;
  if (!installed && !offer.installed_on_device) return null;
  const order = installed && available ? compareReleases(installed, available) : null;
  return (
    <div role="status" className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs tabular-nums text-muted">
      <span>{installed ? `На iPhone ${installed}` : "Установлено на iPhone"}</span>
      {available && <><span aria-hidden>→</span><span className="text-theme">{chosen && !chosen.isLatest ? "Выбрана" : "Доступна"} {available}</span></>}
      {order !== null && <strong className="rounded-md bg-brand-500/10 px-2 py-1 text-[11px] font-medium text-accent-text">
        {order < 0 ? "Доступно обновление" : order > 0 ? "На iPhone новее" : "Версии совпадают"}
      </strong>}
    </div>
  );
}
