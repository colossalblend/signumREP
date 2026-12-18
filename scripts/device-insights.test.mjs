import assert from "node:assert/strict";
import test from "node:test";
import { availableRelease, compareReleases, gigabytes, installedRelease, storageUsage } from "../src/lib/deviceInsights.ts";

const app = { bundle_id: "com.Bank.Main", app_store_id: "12345", marketing_version: "2.9", version: "5001" };

test("match exact normalized bundle, never name, prefix, conflicting store ID or offloaded app", () => {
  const offer = { bundle_id: " com.bank.main ", app_store_id: "12345" };
  assert.equal(installedRelease([app], offer), "2.9");
  for (const change of [{ bundle_id: "com.bank.main.test" }, { app_store_id: "222" }, { is_placeholder: true }, { marketing_version: null }]) {
    assert.equal(installedRelease([{ ...app, ...change }], offer), null);
  }
  assert.equal(installedRelease([], offer), null);
});

test("store-only offers need one unambiguous exact numeric item ID", () => {
  for (const bundle_id of ["", "NONE", "app.store.12345"]) {
    const offer = { bundle_id, app_store_id: "12345" };
    assert.equal(installedRelease([app], offer), "2.9");
    assert.equal(installedRelease([app, { ...app, bundle_id: "other.bank" }], offer), null);
    assert.equal(installedRelease([app], { ...offer, app_store_id: "1234" }), null);
    assert.equal(installedRelease([app], { ...offer, app_store_id: "" }), null);
  }
});

test("chosen release supersedes offer; unresolved external IDs are never versions", () => {
  const chosen = version => ({ version, externalVersionId: "123456" });
  assert.equal(availableRelease("4.0", chosen("3.2")), "3.2");
  assert.equal(availableRelease("4.0", null), "4.0");
  for (const value of ["", "123456", "987654321"]) assert.equal(availableRelease("4.0", chosen(value)), null);
});

test("compare numeric components with missing zeroes and no integer truncation", () => {
  assert.equal(compareReleases("1.9", "1.10"), -1);
  assert.equal(compareReleases("2.01.0", "2.1"), 0);
  assert.equal(compareReleases("2.0.0.1", "2"), 1);
  assert.equal(compareReleases("2.9007199254740993", "2.9007199254740992"), 1);
  for (const invalid of ["", "1..1", "2-beta", "latest", "1."]) assert.equal(compareReleases(invalid, "2"), null);
});

test("byte counters distinguish a full disk from missing, unsafe and inconsistent samples", () => {
  for (const data of [null, {}, { total: 0, free: 0 }, { total: 42 }, { total: 42, free: -1 }, { total: 1e20, free: 0 }, { total: 42, free: 43 }]) {
    assert.equal(storageUsage(data), null);
  }
  assert.equal(storageUsage({ total: 128e9, free: 0 }).used, 128e9);
  assert.equal(storageUsage({ total: 128e9, free: 48e9 }).used, 80e9);
  assert.equal(gigabytes(128e9), "128 ГБ");
  assert.equal(gigabytes(1), "< 0,1 ГБ");
});
