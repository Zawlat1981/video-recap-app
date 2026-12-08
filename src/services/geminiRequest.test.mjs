import { strict as assert } from "node:assert";
import { registerHooks } from "node:module";
import { test } from "node:test";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith(".") && !/\.[cm]?[jt]s$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
    return nextResolve(specifier, context);
  },
});
const { geminiComplete, testGeminiKey } = await import("./geminiEngine.ts");
const { transcribeAudio } = await import("./autoCaptions.ts");

test("key test and chat retry an unavailable model with identical input", async () => {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    if (url.includes("gemini-2.5-flash:")) return new Response("", { status: 404 });
    return Response.json({ candidates: [{ content: { parts: [{ text: "OK" }] } }] });
  };
  try {
    await testGeminiKey("test-key");
    assert.equal(await geminiComplete("test-key", [{ role: "user", content: "Hello" }], 128), "OK");
    for (let i = 0; i < calls.length; i += 2) {
      assert.match(calls[i].url, /v1beta\/models\/gemini-2\.5-flash:generateContent$/);
      assert.match(calls[i + 1].url, /v1beta\/models\/gemini-2\.5-flash-lite:generateContent$/);
      assert.equal(calls[i].init.body, calls[i + 1].init.body);
      assert.equal(calls[i + 1].init.headers["x-goog-api-key"], "test-key");
      assert.equal(calls[i].init.signal, calls[i + 1].init.signal);
    }
  } finally { globalThis.fetch = original; }
});

test("auto captions retry a 503 with the same audio and return timestamps", async () => {
  const originalFetch = globalThis.fetch;
  const originalReader = globalThis.FileReader;
  const calls = [];
  globalThis.FileReader = class {
    readAsDataURL() { this.result = "data:audio/wav;base64,YQ=="; this.onload(); }
  };
  globalThis.fetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    if (calls.length === 1) return new Response("", { status: 503 });
    return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: '[{"start":0,"end":2,"text":"hello"}]' }] } }] });
  };
  try {
    assert.deepEqual(await transcribeAudio("test-key", new Blob(["a"], { type: "audio/wav" })), [{ start: 0, end: 2, text: "hello" }]);
    assert.match(calls[1].url, /gemini-2\.5-flash-lite:generateContent$/);
    assert.deepEqual(calls[1].body, calls[0].body);
    assert.deepEqual(calls[1].body.contents[0].parts[1].inlineData, { mimeType: "audio/wav", data: "YQ==" });
  } finally { globalThis.fetch = originalFetch; globalThis.FileReader = originalReader; }
});

test("authentication and rate-limit errors do not retry another model", async () => {
  const original = globalThis.fetch;
  try {
    for (const status of [403, 429]) {
      let count = 0;
      globalThis.fetch = async () => { count++; return new Response("", { status }); };
      await assert.rejects(testGeminiKey("test-key"), new RegExp(`HTTP ${status}`));
      assert.equal(count, 1);
    }
  } finally { globalThis.fetch = original; }
});

test("a failed fallback reports its real status", async () => {
  const original = globalThis.fetch;
  let count = 0;
  globalThis.fetch = async () => new Response("", { status: count++ ? 403 : 404 });
  try { await assert.rejects(testGeminiKey("test-key"), /HTTP 403/); }
  finally { globalThis.fetch = original; }
});
