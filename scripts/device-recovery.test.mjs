import assert from "node:assert/strict";
import { createServer } from "vite";
import { chromium } from "../.ci-browser/node_modules/playwright-core/index.mjs";

const server = await createServer({ server: { host: "127.0.0.1", port: 0, strictPort: false, open: false } });
await server.listen();
let browser;
try {
  browser = await chromium.launch({ channel: "msedge" });
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto(new URL("scripts/device-recovery.html", server.resolvedUrls.local[0]).href);
  const status = page.getByRole("status");
  await status.filter({ hasText: /iPhone не найден/ }).waitFor();
  await page.waitForFunction(() => window.reads >= 2);
  assert.equal(await page.evaluate(() => window.scans), 1, "no repeated full searches while unplugged");
  await page.evaluate(() => { window.phones = ["B"]; });
  await status.filter({ hasText: /Выберите нужный iPhone/ }).waitFor();
  assert.equal(await page.getByText(/Phone B/).count(), 0);
  await page.evaluate(() => { window.phones = ["A"]; });
  await page.getByText(/Phone A/).waitFor();
  await page.evaluate(() => { window.serviceDown = true; window.reads = 0; });
  await page.waitForFunction(() => window.reads > 0);
  await status.filter({ hasText: /Служба связи с iPhone не отвечает/ }).waitFor();
  assert.equal(await page.getByText(/^iPhone найден$/).count(), 0);
  assert.equal(await page.evaluate(() => window.scans), 3, "service error should not clear selection");
  await page.evaluate(() => { window.serviceDown = false; window.phones = []; });
  await status.filter({ hasText: /iPhone не найден/ }).waitFor();
  await page.evaluate(() => { window.phones = ["A"]; });
  await page.getByText(/Phone A/).waitFor();
  await page.getByRole("button", { name: /Установка по USB/ }).click();
  await page.waitForFunction(() => window.choice === "usb");
  assert.equal(await page.evaluate(() => window.scans), 5);
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  await server.close();
}
