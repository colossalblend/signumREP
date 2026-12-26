const DAY = 86_400_000;
const MAX_CHARS = 2_800_000;
const MAX_ENTRIES = 512;
const MAX_BYTES = 64 * 1024 * 1024;

export function imageKey(src: string) {
  if (src.length > 2048 || !/^https:\/\/(?:is\d+(?:-ssl)?\.mzstatic\.com\/image\/thumb|cdn\.appbank\.pw\/(?:normal|fake)|pwa\.appbank\.pw\/icons)\/[\w./~-]+\.(?:png|jpe?g|webp)(?:\?signum_cb=\d{1,6})?$/.test(src)) return null;
  if (new URL(src).href !== src) return null;
  return src.split("?")[0];
}

type Entry = { key: string; saved: number; bytes: number };

export function evictions(oldestFirst: Entry[], next: Entry) {
  const drop: string[] = [];
  let count = 1, bytes = next.bytes;
  for (let i = oldestFirst.length - 1; i >= 0; i--) {
    const item = oldestFirst[i];
    if (item.key === next.key) continue;
    if (count >= MAX_ENTRIES || bytes + item.bytes > MAX_BYTES || item.saved > next.saved || next.saved - item.saved > 30 * DAY) {
      drop.push(item.key);
    } else {
      count++;
      bytes += item.bytes;
    }
  }
  return drop;
}

let opening: Promise<IDBDatabase> | undefined;
function database() {
  return opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("signum-public-artwork", 1);
    let blocked = false;
    request.onupgradeneeded = () => {
      request.result.createObjectStore("images", { keyPath: "key" });
      request.result.createObjectStore("metadata", { keyPath: "key" }).createIndex("age", "saved");
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => { blocked = true; reject(new Error("IndexedDB blocked")); };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) { db.close(); return; }
      db.onversionchange = db.onclose = () => { db.close(); opening = undefined; };
      resolve(db);
    };
  }).catch(error => { opening = undefined; throw error; });
}

type ImageRecord = Entry & { data: string };
async function read(key: string) {
  const db = await database();
  return new Promise<ImageRecord | undefined>((resolve, reject) => {
    const tx = db.transaction("images");
    const request = tx.objectStore("images").get(key);
    tx.onabort = () => reject(tx.error);
    tx.oncomplete = () => resolve(request.result);
  });
}

async function write(key: string, data?: string) {
  const db = await database();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["images", "metadata"], "readwrite");
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    const store = tx.objectStore("images");
    const metadata = tx.objectStore("metadata");
    function remove(id: string) { store.delete(id); metadata.delete(id); }
    if (!data) { remove(key); return; }
    const next = { key, saved: Date.now(), bytes: 2 * (data.length + key.length) };
    // Pruning and insertion commit together without reading image payloads.
    const request = metadata.index("age").getAll();
    request.onsuccess = () => {
      for (const id of evictions(request.result, next)) remove(id);
      metadata.put(next);
      store.put({ ...next, data });
    };
  });
}

function valid(data: unknown): data is string {
  return typeof data === "string" && data.length <= MAX_CHARS && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(data);
}

export function forgetImage(key: string) {
  void write(key).catch(() => undefined);
}

type Job = { controller: AbortController; users: number; result: Promise<string | null> };
const pending = new Map<string, Job>();
let generation = 0;
export async function clearArtwork() {
  generation++;
  for (const job of pending.values()) job.controller.abort();
  pending.clear();
  const db = await database();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["images", "metadata"], "readwrite");
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    tx.objectStore("images").clear();
    tx.objectStore("metadata").clear();
  });
}

export async function resolveImage(key: string, signal: AbortSignal, show: (data: string) => void,
  download: (signal: AbortSignal) => Promise<string | null>) {
  if (signal.aborted || imageKey(key) !== key) return;
  const current = generation;
  const cached = await read(key).catch(() => undefined);
  if (signal.aborted || current !== generation) return;
  const age = cached ? Date.now() - cached.saved : Infinity;
  const usable = cached && age >= 0 && age <= 30 * DAY && valid(cached.data);
  if (usable) {
    show(cached.data);
    if (age < DAY || signal.aborted || current !== generation) return;
  }
  let job = pending.get(key);
  if (!job) {
    const controller = new AbortController();
    const result = download(controller.signal).then(data => {
      if (controller.signal.aborted || !valid(data)) return null;
      void write(key, data).catch(() => undefined);
      return data;
    }).catch(() => null).finally(() => {
      if (pending.get(key)?.controller === controller) pending.delete(key);
    });
    job = { controller, result, users: 0 };
    pending.set(key, job);
  }
  const active = job;
  active.users++;
  const release = () => {
    if (--active.users === 0 && pending.get(key) === active) {
      pending.delete(key);
      active.controller.abort();
    }
  };
  signal.addEventListener("abort", release, { once: true });
  const fresh = await active.result;
  signal.removeEventListener("abort", release);
  if (!signal.aborted && current === generation && (fresh || !usable)) show(fresh ?? key);
}
