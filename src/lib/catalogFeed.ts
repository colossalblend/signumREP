import type { CatalogFeed } from "../types";

export async function refreshFeed(
  signal: AbortSignal,
  local: (() => Promise<CatalogFeed | null>) | null,
  refresh: () => Promise<CatalogFeed>,
  show: (feed: CatalogFeed, initial: boolean) => void,
) {
  if (signal.aborted) return;
  let settled = false;
  if (local) {
    void local().then(feed => {
      if (feed && !settled && !signal.aborted) show(feed, true);
    }, () => undefined); // A cache miss never blocks the live request.
  }
  try {
    const feed = await refresh();
    if (!signal.aborted) show(feed, false);
  } finally {
    settled = true;
  }
}
