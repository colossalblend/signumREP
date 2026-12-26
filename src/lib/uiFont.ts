const MAX_BYTES = 16 * 1024 * 1024;
const fileKey = /^file:[a-f0-9]{32}$/i;
const storeName = "fonts";
type FontData = { name: string; bytes: ArrayBuffer };
type Loaded = { data: FontData; face: FontFace };

// Store a local copy, never an absolute path or a reference to a temporary File.
function localFont(key: string, operation: "get" | "put" | "prune", data?: FontData) {
  return new Promise<FontData | undefined>((resolve, reject) => {
    const request = indexedDB.open("signum-ui-fonts", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      try {
        const tx = db.transaction(storeName, operation === "get" ? "readonly" : "readwrite");
        const store = tx.objectStore(storeName);
        const job = operation === "get" ? store.get(key) : undefined;
        if (operation === "put") store.put(data, key);
        if (operation === "prune") {
          const keys = store.getAllKeys();
          keys.onsuccess = () => {
            for (const id of keys.result) if (id !== key) store.delete(id);
          };
        }
        tx.oncomplete = () => resolve(job?.result);
        tx.onabort = () => reject(tx.error);
      } catch (error) {
        reject(error);
      } finally {
        db.close();
      }
    };
  });
}

let cached: { key: string; result: Promise<Loaded> } | undefined;
let active: FontFace | undefined;
let selected = "";

async function decode(key: string, data?: FontData): Promise<Loaded> {
  if (!data || typeof data.name !== "string" || !(data.bytes instanceof ArrayBuffer)
    || !data.bytes.byteLength || data.bytes.byteLength > MAX_BYTES) {
    throw new Error("Файл шрифта недоступен на этом компьютере. Выберите его заново.");
  }
  try {
    const face = await new FontFace(`SignumFont${key.slice(5)}`, data.bytes).load();
    return { data, face };
  } catch {
    throw new Error("Не удалось прочитать шрифт. Проверьте формат или выберите другой файл.");
  }
}

export async function prepareUiFont(file: File) {
  if (!/\.(ttf|otf|woff2?)$/i.test(file.name) || !file.size || file.size > MAX_BYTES) {
    throw new Error("Выберите TTF, OTF, WOFF или WOFF2 размером до 16 МБ.");
  }
  const id = crypto.getRandomValues(new Uint8Array(16));
  const key = "file:" + Array.from(id, b => b.toString(16).padStart(2, "0")).join("");
  const loaded = await decode(key, { name: file.name, bytes: await file.arrayBuffer() });
  return () => {
    cached = { key, result: Promise.resolve(loaded) };
    return key;
  };
}

function load(key: string) {
  if (cached?.key !== key) {
    const result = localFont(key, "get").then(data => decode(key, data));
    cached = { key, result };
  }
  return cached.result;
}

export async function uiFontName(key: string) {
  if (fileKey.test(key)) return (await load(key)).data.name;
  return key.startsWith("system:") ? key.slice(7) : "Шрифт приложения";
}

export function applyUiFont(key = "") {
  if (selected === key) return;
  selected = key;
  if (active) document.fonts.delete(active);
  active = undefined;
  const root = document.documentElement;
  root.removeAttribute("data-ui-font");
  root.style.removeProperty("--user-font");
  const apply = (family: string) => {
    root.style.setProperty("--user-font", `"${CSS.escape(family)}", Inter, "Segoe UI", sans-serif`);
    root.setAttribute("data-ui-font", "");
  };
  if (fileKey.test(key)) {
    void load(key).then(({ face }) => {
      if (selected !== key) return;
      document.fonts.add(face);
      active = face;
      apply(face.family);
    }).catch(() => {
      // Keep the built-in font. The picker reports missing files after a profile transfer.
      if (cached?.key === key) cached = undefined;
    });
  } else {
    cached = undefined;
    if (key.startsWith("system:") && key.length > 7) apply(key.slice(7));
  }
}

// Commit bytes before their settings reference. Leave the old font intact on failure.
export async function saveWithUiFont(previous: string, next: string, save: () => Promise<void>) {
  if (previous === next) return save();
  if (fileKey.test(next)) {
    try {
      await localFont(next, "put", (await load(next)).data);
    } catch {
      throw new Error("Не удалось сохранить шрифт. Проверьте свободное место и повторите попытку.");
    }
  }
  // Autostart can fail after settings were written. Prune only on confirmed success.
  await save();
  if (fileKey.test(previous) || fileKey.test(next)) {
    await localFont(next, "prune").catch(() => console.warn("Не удалось удалить копию шрифта"));
  }
}
