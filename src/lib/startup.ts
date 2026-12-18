import { invoke } from "@tauri-apps/api/core";
import intro from "../../assets/startup/signum-intro.webp";

const splash = document.getElementById("startup");
const root = document.getElementById("root");
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.classList.contains("lite-reduce-motion");
const pending = new Set(["settings", "catalog", "mounted"]);
let finished = false;
let played = false;

export function revealWindow(immediate = false) {
  if (finished) return;
  finished = true;
  root?.removeAttribute("inert");
  if (immediate || reduced) splash?.remove();
  else {
    splash?.classList.add("leaving");
    window.setTimeout(() => splash?.remove(), 420);
  }
  window.dispatchEvent(new Event("signum:opened"));
}

export function startupReady(part: "settings" | "catalog" | "mounted") {
  if (!pending.delete(part)) return;
  if (played && pending.size === 0) revealWindow();
}

export function startupVisible() { return !finished && !!splash; }

async function showFirstFrame() {
  const image = document.querySelector<HTMLImageElement>("#launch-mark");
  // Hidden WebView2 windows may suspend requestAnimationFrame. Decoding the
  // small first frame works while hidden; begin the animation once visible.
  await image?.decode().catch(() => undefined);
  if ("__TAURI_INTERNALS__" in window) {
    await invoke("startup_frame_ready").catch(() => undefined);
  }
  // A tray launch preloads the app offscreen. Start the visual timeline only
  // when the user actually opens the window for the first time.
  if (document.hidden) {
    await new Promise<void>(resolve => {
      const visible = () => {
        if (document.hidden) return;
        document.removeEventListener("visibilitychange", visible);
        resolve();
      };
      document.addEventListener("visibilitychange", visible);
    });
  }
  if (finished) return;
  if (image && !reduced) {
    const poster = image.src;
    image.onerror = () => { image.onerror = null; image.src = poster; };
    image.src = intro;
  }
  window.setTimeout(() => {
    played = true;
    if (!pending.size) revealWindow();
  }, reduced ? 0 : 3600);
  // Slow network requests must not block local features. Keep the mark up
  // until the interface is mounted even if its bundle takes longer to load.
  window.setTimeout(() => {
    startupReady("catalog");
    startupReady("settings");
  }, reduced ? 300 : 4400);
}

if (splash) {
  void showFirstFrame();
}
