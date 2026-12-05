import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const source = await readFile(new URL("../../public/sw.js", import.meta.url), "utf8");

function worker() {
  const handlers = new Map();
  const entries = new Map();
  const key = (request) => typeof request === "string" ? request : request.url;
  const cache = {
    match: async (request) => entries.get(key(request)),
    put: async (request, response) => { entries.set(key(request), response); },
  };
  let online = true;
  let calls = 0;
  const self = {
    location: { origin: "https://example.test" },
    addEventListener: (type, handler) => handlers.set(type, handler),
  };
  runInNewContext(source, {
    self, URL, Request, console,
    caches: { open: async () => cache },
    fetch: async () => {
      calls++;
      if (!online) throw new Error("offline");
      return new Response("network");
    },
  });
  const request = async (path, mode = "cors") => {
    let response;
    handlers.get("fetch")({
      request: { method: "GET", url: `https://example.test${path}`, mode, headers: new Headers() },
      respondWith: (promise) => { response = promise; },
    });
    return response;
  };
  return { entries, request, setOnline: (value) => { online = value; }, calls: () => calls };
}

test("prefers the network for navigation and falls back to the latest cached page", async () => {
  const sw = worker();
  sw.entries.set("/", new Response("stale"));
  assert.equal(await (await sw.request("/", "navigate")).text(), "network");
  sw.setOnline(false);
  assert.equal(await (await sw.request("/?export=ready", "navigate")).text(), "network");
  assert.equal(sw.calls(), 2);
});

test("refreshes static assets but never intercepts API requests", async () => {
  const sw = worker();
  const asset = "https://example.test/ffmpeg/ffmpeg-worker.js";
  sw.entries.set(asset, new Response("stale"));
  assert.equal(await (await sw.request("/ffmpeg/ffmpeg-worker.js")).text(), "network");
  sw.setOnline(false);
  assert.equal(await (await sw.request("/ffmpeg/ffmpeg-worker.js")).text(), "network");
  assert.equal(await sw.request("/api/video"), undefined);
  await assert.rejects(sw.request("/_next/static/missing.js"), /offline/);
});

test("caches the AI worker and runtime assets for offline use", async () => {
  const sw = worker();
  const paths = [
    "/_next/static/chunks/ai-worker.js",
    "/ai-runtime/transformers.web.min.js",
    "/ai-runtime/ort-wasm-simd-threaded.jsep.mjs",
    "/ai-runtime/ort-wasm-simd-threaded.jsep.wasm",
  ];
  for (const path of paths) assert.equal(await (await sw.request(path)).text(), "network");
  sw.setOnline(false);
  for (const path of paths) assert.equal(await (await sw.request(path)).text(), "network");
});
