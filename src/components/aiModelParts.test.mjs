import { strict as assert } from "node:assert";
import { test } from "node:test";
import { cacheModelInParts } from "./aiModelParts.ts";

const fakeCache = () => {
  const store = new Map();
  return {
    store,
    match: async (key) => store.has(key) ? new Response(store.get(key).body.slice(0), { headers: store.get(key).headers }) : undefined,
    put: async (key, response) => { store.set(key, { body: await response.arrayBuffer(), headers: Object.fromEntries(response.headers) }); },
    delete: async (key) => store.delete(key),
  };
};
const data = new Uint8Array(Array.from({ length: 25 }, (_, i) => i));
const range = (log) => async (start, end) => { log.push(start); return new Response(data.slice(start, end + 1), { status: 206 }); };

test("downloads parts, joins them and removes the parts", async () => {
  const cache = fakeCache();
  const progress = [];
  await cacheModelInParts({ cache, url: "u", total: 25, partSize: 10, fetchRange: range([]), onProgress: (n) => progress.push(n) });
  assert.deepEqual([...new Uint8Array(cache.store.get("u").body)], [...data]);
  assert.deepEqual([...cache.store.keys()], ["u"]);
  assert.equal(progress.at(-1), 25);
});

test("resumes after an interruption without refetching finished parts", async () => {
  const cache = fakeCache();
  let calls = 0;
  const flaky = async (start, end) => { if (start === 10 && calls++ >= 0) throw new Error("network"); return new Response(data.slice(start, end + 1), { status: 206 }); };
  await assert.rejects(cacheModelInParts({ cache, url: "u", total: 25, partSize: 10, retries: 0, fetchRange: flaky, onProgress: () => {} }), /network/);
  assert.ok(cache.store.has("u?clipnest-part=0") && !cache.store.has("u") && !cache.store.has("u?clipnest-part=1"));
  const log = [];
  await cacheModelInParts({ cache, url: "u", total: 25, partSize: 10, fetchRange: range(log), onProgress: () => {} });
  assert.deepEqual(log, [10, 20]);
  assert.deepEqual([...new Uint8Array(cache.store.get("u").body)], [...data]);
});

test("retries a failed part and rejects short or non-range responses", async () => {
  const cache = fakeCache();
  let first = true;
  const once = async (start, end) => { if (first) { first = false; throw new Error("blip"); } return new Response(data.slice(start, end + 1), { status: 206 }); };
  await cacheModelInParts({ cache, url: "u", total: 25, partSize: 25, retryDelayMs: 1, fetchRange: once, onProgress: () => {} });
  assert.ok(cache.store.has("u"));
  await assert.rejects(cacheModelInParts({ cache: fakeCache(), url: "u", total: 25, partSize: 25, retries: 0, fetchRange: async () => new Response(data, { status: 200 }), onProgress: () => {} }), /HTTP 200/);
  await assert.rejects(cacheModelInParts({ cache: fakeCache(), url: "u", total: 25, partSize: 25, retries: 0, fetchRange: async () => new Response(data.slice(0, 5), { status: 206 }), onProgress: () => {} }), /incomplete/);
});
