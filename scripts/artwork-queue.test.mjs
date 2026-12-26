import assert from "node:assert/strict";
import test from "node:test";
import { holdArtworkPrefetch, queueArtwork } from "../src/lib/artworkQueue.ts";
import { clearArtwork, resolveImage } from "../src/lib/catalogImages.ts";

test("foreground bypasses paused prefetch and promotion runs only once", async () => {
  const release = holdArtworkPrefetch();
  const calls = [];
  const queued = queueArtwork(async () => { calls.push("near"); }, true);
  const gone = queueArtwork(async () => { calls.push("gone"); }, true);
  gone.cancel();
  queueArtwork(async () => { calls.push("visible"); }, false);
  assert.deepEqual(calls, ["visible"]);
  queued.setBackground(false);
  queued.setBackground(false);
  release();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ["visible", "near"]);
});

test("at most five foreground jobs run and cancelled waiters never start", async () => {
  const gate = Promise.withResolvers();
  const calls = [];
  const tasks = Array.from({ length: 7 }, (_, index) => queueArtwork(async () => {
    calls.push(index);
    await gate.promise;
  }, false));
  assert.deepEqual(calls, [0, 1, 2, 3, 4]);
  tasks[5].cancel();
  gate.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, [0, 1, 2, 3, 4, 6]);
});

test("clearing while a disk read is pending prevents a late download without IndexedDB", async () => {
  const calls = [];
  const work = resolveImage("https://cdn.appbank.pw/normal/bank/main.png",
    new AbortController().signal, data => calls.push(data), async () => { calls.push("download"); return null; });
  await assert.rejects(clearArtwork(), ReferenceError);
  await work;
  assert.deepEqual(calls, []);
});
