import assert from "node:assert/strict";
import { createServer } from "vite";
import { chromium } from "../.ci-browser/node_modules/playwright-core/index.mjs";

// Render the real React hook and dialog in the Windows runner's Edge. No Apple account or local files.
const server = await createServer({ server: { host: "127.0.0.1", port: 0, strictPort: false, open: false } });
await server.listen();
let browser;
try {
  browser = await chromium.launch({ channel: "msedge" });
  for (const [theme, design, width, reducedMotion] of [
    ["dark", "default", 900, "no-preference"], ["light", "win11", 420, "reduce"],
  ]) {
    const page = await browser.newPage({ viewport: { width, height: 640 }, reducedMotion });
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on("pageerror", e => { errors.push(e.message); console.error(e); });
    await page.goto(new URL("scripts/existing-export.html", server.resolvedUrls.local[0]).href);
    await page.evaluate(({ theme, design }) => {
      document.documentElement.className = theme;
      document.documentElement.dataset.design = design;
    }, { theme, design });
    const start = page.getByRole("button", { name: "Скачать IPA" });
    const dialog = page.getByRole("dialog");
    const count = () => page.evaluate(() => window.enqueued);
    await page.evaluate(() => {
      window.active = true;
      window.addEventListener("signum:already-active", event => { window.duplicate = event.detail; }, { once: true });
    });
    await start.click();
    await page.waitForFunction(() => window.duplicate === "export");
    assert.equal(await dialog.count(), 0);
    assert.equal(await count(), 0);
    await page.evaluate(() => { window.active = false; });
    await start.click();
    await dialog.getByText("Эта версия уже скачана").waitFor();
    assert.equal(await count(), 0);
    assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), true);
    assert.equal(await dialog.evaluate(el => getComputedStyle(el).animationName !== "none"), reducedMotion !== "reduce");
    await dialog.evaluate(el => Promise.allSettled(el.getAnimations({ subtree: true }).map(a => a.finished)));
    await page.screenshot({ path: `export-previews/${theme}-${design}.png` });
    await dialog.getByRole("button", { name: /Открыть папку/ }).click();
    await page.waitForFunction(() => window.opened === 1);
    await dialog.getByText("Не скачивать", { exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await count(), 0);
    await start.click();
    await dialog.waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await count(), 0);
    await start.click();
    await dialog.getByRole("button", { name: "Скачать ещё раз" }).click();
    await page.waitForFunction(() => window.enqueued === 1);
    await page.evaluate(() => { window.file = null; });
    await start.click();
    await page.waitForFunction(() => window.enqueued === 2);
    assert.equal(await dialog.count(), 0);
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`OK: ${theme}/${design}, open, skip, Escape, download again and first download`);
  }
} finally {
  await browser?.close();
  await server.close();
}
