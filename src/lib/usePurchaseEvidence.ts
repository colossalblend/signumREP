import { useEffect, useState } from "react";
import type { AppleAccountInfo, PurchaseHistoryResult } from "../types";
import { historyMatches } from "./catalogVersions";
import { command } from "./tauri";

export function usePurchaseEvidence(accounts: AppleAccountInfo[], ids: string[]) {
  const key = ids.join(",");
  const [matches, setMatches] = useState<{ key: string; emails: Set<string> }>();
  useEffect(() => {
    let closed = false;
    setMatches(undefined);
    if (!key || !accounts.length) return;
    const targets = key.split(",");
    void (async () => {
      const emails = new Set<string>();
      for (const { email } of accounts) {
        if (closed) return;
        const history = await command<PurchaseHistoryResult | null>("get_cached_purchase_history", { email }).catch(() => null);
        if (!closed && historyMatches(history, email, targets)) {
          emails.add(email);
          setMatches({ key, emails: new Set(emails) });
        }
      }
    })();
    return () => { closed = true; };
  }, [accounts, key]);
  return (email: string) => matches?.key === key && matches.emails.has(email);
}
