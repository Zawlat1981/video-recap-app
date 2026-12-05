import { strict as assert } from "node:assert";
import { test } from "node:test";
import { requestPersistentStorage } from "./aiStorage.ts";

test("requests persistent storage and accepts a grant", async () => {
  let calls = 0;
  assert.equal(await requestPersistentStorage({ persist: async () => { calls++; return true; } }), "");
  assert.equal(calls, 1);
});

test("warns when persistent storage is denied, unavailable or fails", async () => {
  assert.match(await requestPersistentStorage({ persist: async () => false }), /not granted/);
  assert.match(await requestPersistentStorage(undefined), /unavailable/);
  assert.match(await requestPersistentStorage({ persist: async () => { throw new Error("blocked"); } }), /failed.*blocked/);
});
