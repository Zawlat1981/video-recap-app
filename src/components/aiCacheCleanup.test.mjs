import { strict as assert } from "node:assert";
import { test } from "node:test";
import { clearOldModelCaches } from "./aiCacheCleanup.ts";

test("keeps the current model and removes old model caches", async () => {
  const caches = new Map([
    ["transformers-cache", new Map([["https://h/new/a", 1], ["https://h/new/b", 1], ["https://h/old/model", 1], ["https://h/old/model?clipnest-part=0", 1]])],
    ["huggingface-v1", new Map([["x", 1]])],
    ["clipnest-v13", new Map([["y", 1]])],
  ]);
  const storage = {
    keys: async () => [...caches.keys()],
    delete: async (name) => caches.delete(name),
    open: async (name) => ({ keys: async () => [...caches.get(name).keys()].map((url) => ({ url })), delete: async ({ url }) => caches.get(name).delete(url) }),
  };
  assert.equal(await clearOldModelCaches(storage, "https://h/new/"), 3);
  assert.deepEqual([...caches.get("transformers-cache").keys()], ["https://h/new/a", "https://h/new/b"]);
  assert.deepEqual([...caches.keys()], ["transformers-cache", "clipnest-v13"]);
});
