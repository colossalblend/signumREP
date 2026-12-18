import assert from "node:assert/strict";
import test from "node:test";
import { imageKey, evictions, resolveImage } from "../src/lib/catalogImages.ts";
import { refreshFeed } from "../src/lib/catalogFeed.ts";

test("startup shows snapshot before refresh, offline is only final", async () => {
  const cached = { apps: [], from_cache: true };
  const network = Promise.withResolvers();
  const results = [];
  const run = refreshFeed(new AbortController().signal, async () => cached, () => network.promise,
    (feed, initial) => results.push(initial ? "snapshot" : feed.from_cache ? "offline" : "online"));
  await Promise.resolve();
  assert.deepEqual(results, ["snapshot"]);
  network.resolve(cached);
  await run;
  assert.deepEqual(results, ["snapshot", "offline"]);
});

test("late disk reads cannot overwrite fresh data or a client gate", async () => {
  for (const gate of [false, true]) {
    const disk = Promise.withResolvers();
    const results = [];
    const run = refreshFeed(new AbortController().signal, () => disk.promise, async () => {
      if (gate) throw new Error("426");
      return { apps: [] };
    }, (_, initial) => results.push(initial));
    if (gate) await assert.rejects(run, /426/);
    else await run;
    disk.resolve({ apps: [] });
    await Promise.resolve();
    assert.deepEqual(results, gate ? [] : [false]);
  }
});

test("leaving the catalog discards both pending responses", async () => {
  const c = new AbortController();
  const run = refreshFeed(c.signal, async () => ({ apps: [] }), async () => ({ apps: [] }), assert.fail);
  c.abort();
  await run;
});

const key = "https://cdn.appbank.pw/normal/bank/main.png";
const png = "data:image/png;base64,iVBORw0KGgo=";

test("only public artwork shares a key across daily refreshes", () => {
  assert.equal(imageKey(`${key}?signum_cb=12345`), key);
  assert.equal(imageKey("https://pwa.appbank.pw/icons/app.png"), "https://pwa.appbank.pw/icons/app.png");
  assert.equal(imageKey("https://pwa.appbank.pw/private/app.png"), null);
  assert.equal(imageKey("https://is1-ssl.mzstatic.com/image/thumb/x/0x300h.png"), "https://is1-ssl.mzstatic.com/image/thumb/x/0x300h.png");
  for (const raw of ["", png, `${key}?token=x`, `${key}?signum_cb=1&token=x`, `${key}#secret`,
    `${key}/../file.png`, "https://user@cdn.appbank.pw/normal/x.jpg", "https://cdn.appbank.pw.evil/normal/x.jpg"]) {
    assert.equal(imageKey(raw), null);
  }
});

test("enforces byte, count and age limits without charging replacements twice", () => {
  const entry = (key, bytes = 1, saved = 1) => ({ key, bytes, saved });
  const many = Array.from({ length: 512 }, (_, i) => entry(String(i)));
  assert.deepEqual(evictions(many, entry("new")), ["0"]);
  assert.deepEqual(evictions(many, entry("0")), []);
  assert.deepEqual(evictions([entry("a"), entry("b", 64 * 1024 * 1024 - 1)], entry("c")), ["a"]);
  assert.deepEqual(evictions([entry("a")], entry("b", 1, 31 * 86_400_000)), ["a"]);
});

test("missing IndexedDB: one shared request survives one subscriber leaving", async () => {
  const a = new AbortController(), b = new AbortController();
  let calls = 0;
  const results = [];
  const download = async signal => {
    calls++;
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(signal.aborted, false);
    return png;
  };
  const jobs = [a, b].map(c => resolveImage(key, c.signal, data => results.push([c, data]), download));
  await new Promise(resolve => setImmediate(resolve));
  a.abort();
  await Promise.all(jobs);
  assert.equal(calls, 1);
  assert.deepEqual(results, [[b, png]]);
});

test("last subscriber cancels native work and never publishes stale results", async () => {
  const c = new AbortController();
  let native;
  const job = resolveImage(key, c.signal, assert.fail, async signal => {
    native = signal;
    await new Promise(resolve => setImmediate(resolve));
    return png;
  });
  await new Promise(resolve => setImmediate(resolve));
  c.abort();
  await job;
  assert.equal(native.aborted, true);
});

test("invalid response falls back to original artwork", async () => {
  const results = [];
  await resolveImage(key, new AbortController().signal, data => results.push(data), async () => "<html>");
  assert.deepEqual(results, [key]);
});
