export type StoreTarget = { kind: "id" | "bundle"; value: string };

export function parseStoreTarget(query: string): StoreTarget | null {
  const text = query.trim();
  let id = /^(?:id\s*)?([\d\s]+)$/i.exec(text)?.[1].replace(/\s/g, "");
  let bundle = text;
  if (/^(?:(?:https?|itms-apps|itms):\/\/)?(?:apps|itunes)\.apple\.com\//i.test(text)) {
    const url = new URL(/^[a-z-]+:\/\//i.test(text) ? text : `https://${text}`);
    if (/\/(?:developer|artist|album|podcast)\//i.test(url.pathname)) return null;
    id = /\/id(\d{8,12})\/?$/i.exec(url.pathname)?.[1] ?? url.searchParams.get("id") ?? undefined;
    bundle = url.searchParams.get("bundleId") ?? url.searchParams.get("bundle_id") ?? "";
  }
  if (id && /^[1-9]\d{7,11}$/.test(id)) return { kind: "id", value: id };
  if (bundle.length <= 255 && !/^app\.store\./i.test(bundle) && /^[a-z][a-z0-9-]*(?:\.[a-z0-9][a-z0-9-]*)+$/i.test(bundle)) {
    return { kind: "bundle", value: bundle };
  }
  return null;
}

export function directExportInput(target: StoreTarget) {
  return {
    direct_identifier: true,
    title: target.kind === "id" ? `App Store ID ${target.value}` : target.value,
    app_store_id: target.kind === "id" ? target.value : null,
    bundle_id: target.kind === "bundle" ? target.value : "",
    in_store: true,
    already_owned: false,
    min_ios: null,
    version: null,
  };
}

export function matchesStoreTarget(target: StoreTarget, ids: string[] = [], bundles: string[] = []) {
  const values = target.kind === "id" ? ids : bundles;
  return values.some(value => String(value).trim().toLowerCase() === target.value.toLowerCase());
}
