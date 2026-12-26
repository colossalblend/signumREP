import assert from "node:assert/strict";
import test from "node:test";
import { historyMatches, iosSupport, newestCompatible } from "../src/lib/catalogVersions.ts";

test("unknown and malformed iOS are neither compatible nor incompatible", () => {
  for (const value of [undefined, null, "", "0", "..", "17.", "17beta", "17.2.3.4"]) {
    assert.equal(iosSupport("17", value), null);
    assert.equal(iosSupport(value, "17"), null);
  }
  assert.equal(iosSupport("16.10", "16.9.9"), true);
  assert.equal(iosSupport("17", "17.0.0"), true);
  assert.equal(iosSupport("17.0", "17.0.1"), false);
});

test("newest confirmed build follows store order even if requirements are not monotone", () => {
  const rows = [undefined, "18", "16.1", "17", "14"].map(minIos => ({ minIos }));
  assert.equal(newestCompatible(rows, "16.2"), rows[2]);
  assert.equal(newestCompatible(rows, "13"), undefined);
  assert.equal(newestCompatible([], "17"), undefined);
});

test("evidence requires the same account and every exact Adam ID", () => {
  const history = { email: "A@example.org", apps: [{ adamId: "123" }, { adamId: "45" }] };
  assert.equal(historyMatches(history, "a@example.org", ["123", "45"]), true);
  assert.equal(historyMatches(history, "b@example.org", ["123"]), false);
  for (const ids of [[], ["12"], ["123", "4"], [""]]) assert.equal(historyMatches(history, history.email, ids), false);
  assert.equal(historyMatches(null, history.email, ["123"]), false);
});
