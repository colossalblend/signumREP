import { listen } from "@tauri-apps/api/event";
import { useEffect, useSyncExternalStore } from "react";
import type { AuthStatus } from "../types";
import { command } from "./tauri";

type Profile = { email: string; active: boolean; available: boolean; iso2?: string | null };
type Sidebar = { accounts: Profile[]; loading: boolean; error: boolean };
let sidebar: Sidebar = { accounts: [], loading: true, error: false };
let revision = 0;
let auth: Promise<AuthStatus> | undefined;
const listeners = new Set<() => void>();

export function readAppleAuth(force = false) {
  if (!force && auth) return auth;
  const request = command<AuthStatus>("get_auth_status");
  auth = request;
  void request.catch(() => { if (auth === request) auth = undefined; });
  return request;
}

function publish(next: Sidebar) {
  sidebar = next;
  listeners.forEach(listener => listener());
}

export async function refreshProfiles(clear = false) {
  const id = ++revision;
  publish({ accounts: clear ? [] : sidebar.accounts, loading: true, error: false });
  try {
    const accounts = await command<Profile[]>("sidebar_accounts");
    if (revision === id) publish({ accounts, loading: false, error: false });
  } catch {
    if (revision === id) publish({ accounts: [], loading: false, error: true });
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useAppleProfiles() {
  const snapshot = useSyncExternalStore(subscribe, () => sidebar);
  useEffect(() => { if (!revision) void refreshProfiles(); }, []);
  return snapshot;
}

function nameKey(email: string) {
  return `signum.apple.name:${email.trim().toLowerCase()}`;
}

export function profileName(email: string) {
  try { return localStorage.getItem(nameKey(email))?.trim().slice(0, 48) || ""; }
  catch { return ""; }
}

export function saveProfileName(email: string, value: string) {
  const name = value.trim().slice(0, 48);
  try {
    if (name) localStorage.setItem(nameKey(email), name);
    else localStorage.removeItem(nameKey(email));
  } catch { return false; }
  publish({ ...sidebar });
  return true;
}

// Register before mounting either view so a change invalidates both snapshots first.
function invalidate() {
  auth = undefined;
  void refreshProfiles(true);
}
window.addEventListener("signum:account-changed", invalidate);
const subscriptions = [
  listen<string>("apple-logout", ({ payload }) => {
    if (payload) saveProfileName(payload, "");
    window.dispatchEvent(new CustomEvent("signum:account-changed"));
  }),
  listen("apple-region-cached", () => { void refreshProfiles(); }),
  listen("session-expired", () => { auth = undefined; }),
].map(subscription => subscription.catch(() => {
  console.warn("Не удалось подписаться на изменения Apple ID.");
}));

if (import.meta.hot) import.meta.hot.dispose(() => {
  window.removeEventListener("signum:account-changed", invalidate);
  subscriptions.forEach(stop => void stop.then(unlisten => { if (unlisten) unlisten(); }));
});
