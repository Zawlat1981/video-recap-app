import { strict as assert } from "node:assert";
import { test } from "node:test";
import { exportProgress } from "./exportProgress.ts";

test("uses output timestamps and reserves 100% for saved exports", () => {
  assert.equal(exportProgress(5_000_000, 20, 0), 25);
  assert.equal(exportProgress(20_000_000, 20, 25), 99);
  assert.equal(exportProgress(30_000_000, 20, 99), 99);
});

test("ignores invalid and backwards progress", () => {
  assert.equal(exportProgress(-1, 10, 40), 40);
  assert.equal(exportProgress(NaN, 10, 40), 40);
  assert.equal(exportProgress(1_000_000, 0, 40), 40);
  assert.equal(exportProgress(1_000_000, 10, 40), 40);
});
