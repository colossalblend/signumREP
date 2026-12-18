const splash = document.getElementById("startup");
const root = document.getElementById("root");
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.classList.contains("lite-reduce-motion");
const pending = new Set(["settings", "catalog"]);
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

export function startupReady(part: "settings" | "catalog") {
  pending.delete(part);
  if (played && pending.size === 0) revealWindow();
}

export function startupVisible() { return !finished && !!splash; }

if (splash) {
  const image = splash.querySelector("img");
  const start = () => window.setTimeout(() => {
    played = true;
    if (!pending.size) revealWindow();
  }, reduced ? 0 : 3600);
  if (!image || image.complete) start();
  else {
    image.addEventListener("load", start, { once: true });
    image.addEventListener("error", start, { once: true });
  }
  // A slow catalog request must never prevent access to local files or settings.
  window.setTimeout(() => revealWindow(), reduced ? 300 : 4400);
}
