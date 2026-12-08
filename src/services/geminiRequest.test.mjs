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

const reply = () => Response.json({ candidates: [{ content: { parts: [{ text: "OK" }] } }] });
const model = (name, methods = ["generateContent"]) => ({ name: `models/${name}`, supportedGenerationMethods: methods });

test("404 discovers a compatible model across pages, caches it and invalidates it on 404", async () => {
  const original = globalThis.fetch;
  const calls = [];
  let unavailable = false;
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    if (url.includes(":generateContent")) {
      if (url.includes("gemini-3.5-flash-lite:") || (unavailable && url.includes("gemini-3.8-flash:"))) return new Response("", { status: 404 });
      return reply();
    }
    if (!url.includes("pageToken=")) return Response.json({ models: [model("gemini-3.8-flash-tts"), model("gemini-3.7-flash", ["embedContent"])], nextPageToken: "page2" });
    return Response.json({ models: [model("gemini-3.5-flash-lite"), model(unavailable ? "gemini-3.6-flash" : "gemini-3.8-flash")] });
  };
  try {
    await testGeminiKey("AIza-test-discovery");
    assert.match(calls[0].url, /gemini-3\.5-flash-lite:generateContent$/);
    assert.match(calls[2].url, /pageToken=page2/);
    assert.match(calls[3].url, /gemini-3\.8-flash:generateContent$/);
    assert.equal(calls[0].init.body, calls[3].init.body);
    assert.equal(JSON.parse(calls[0].init.body).systemInstruction, undefined);
    assert.equal(calls[1].init.headers["x-goog-api-key"], "AIza-test-discovery");
    assert.equal(await geminiComplete("AIza-test-discovery", [{ role: "user", content: "Hello" }], 128), "OK");
    assert.match(calls[4].url, /gemini-3\.8-flash:generateContent$/);
    unavailable = true;
    await testGeminiKey("AIza-test-discovery");
    assert.match(calls.at(-1).url, /gemini-3\.6-flash:generateContent$/);
    await testGeminiKey("AQ.different-account");
    assert.match(calls.at(-1).url, /gemini-3\.6-flash:generateContent$/);
    assert.equal(calls.at(-1).init.headers["x-goog-api-key"], "AQ.different-account");
  } finally { globalThis.fetch = original; }
});

test("model-list authentication retries with a query key only after header rejection", async () => {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    if (url.includes("gemini-3.5-flash-lite:")) return new Response("", { status: 404 });
    if (url.includes(":generateContent")) return reply();
    if (!url.includes("key=")) return new Response("", { status: 401 });
    return Response.json({ models: [model("gemini-3.8-flash")] });
  };
  try {
    await testGeminiKey("AQ.synthetic+key");
    assert.equal(calls[1].init.headers["x-goog-api-key"], "AQ.synthetic+key");
    assert.equal(new URL(calls[2].url).searchParams.get("key"), "AQ.synthetic+key");
    assert.equal(calls[2].init.referrerPolicy, "no-referrer");
    assert.match(calls[3].url, /gemini-3\.8-flash:generateContent$/);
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
    assert.deepEqual(await transcribeAudio("AQ.captions-test", new Blob(["a"], { type: "audio/wav" })), [{ start: 0, end: 2, text: "hello" }]);
    assert.match(calls[0].url, /gemini-3\.5-flash-lite:generateContent$/);
    assert.match(calls[1].url, /gemini-3\.8-flash:generateContent$/);
    assert.deepEqual(calls[1].body, calls[0].body);
    assert.deepEqual(calls[1].body.contents[0].parts[1].inlineData, { mimeType: "audio/wav", data: "YQ==" });
    assert.equal(calls[1].body.generationConfig.thinkingConfig, undefined);
  } finally { globalThis.fetch = originalFetch; globalThis.FileReader = originalReader; }
});

test("auto captions discover a replacement after 404 without changing the audio request", async () => {
  const originalFetch = globalThis.fetch;
  const originalReader = globalThis.FileReader;
  const calls = [];
  globalThis.FileReader = class {
    readAsDataURL() { this.result = "data:audio/wav;base64,YQ=="; this.onload(); }
  };
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    if (url.includes("gemini-3.5-flash-lite:")) return new Response("", { status: 404 });
    if (!url.includes(":generateContent")) return Response.json({ models: [model("gemini-3.8-flash")] });
    return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: '[{"start":0,"end":2,"text":"hello"}]' }] } }] });
  };
  try {
    await transcribeAudio("AQ.discovery-captions", new Blob(["a"], { type: "audio/wav" }));
    assert.match(calls[2].url, /gemini-3\.8-flash:generateContent$/);
    assert.equal(calls[0].init.body, calls[2].init.body);
    assert.equal(calls[0].init.signal, calls[2].init.signal);
  } finally { globalThis.fetch = originalFetch; globalThis.FileReader = originalReader; }
});

test("discovery retries the next listed model when a listed model also returns 404", async () => {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(url);
    if (!url.includes(":generateContent")) return Response.json({ models: [model("gemini-3.8-flash"), model("gemini-3.6-flash")] });
    return url.includes("gemini-3.6-flash:") ? reply() : new Response("", { status: 404 });
  };
  try {
    await testGeminiKey("AQ.listed-unavailable");
    assert.match(calls[2], /gemini-3\.8-flash:generateContent$/);
    assert.match(calls[4], /gemini-3\.6-flash:generateContent$/);
  } finally { globalThis.fetch = original; }
});

test("discovery with no match tries the requested fallbacks and reports when none work", async () => {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(url);
    return url.includes(":generateContent") ? new Response("", { status: 404 }) : Response.json({ models: [model("gemini-3.8-flash-image")] });
  };
  try {
    await assert.rejects(testGeminiKey("AIza-no-models"), /No available Gemini Flash model/);
    assert.match(calls[2], /gemini-3\.8-flash:generateContent$/);
    assert.match(calls[3], /gemini-3\.6-flash:generateContent$/);
  } finally { globalThis.fetch = original; }
});

test("malformed model lists and repeated pagination tokens are reported", async () => {
  const original = globalThis.fetch;
  try {
    for (const data of [{ models: "invalid" }, { models: [], nextPageToken: "again" }]) {
      globalThis.fetch = async (url) => url.includes(":generateContent") ? new Response("", { status: 404 }) : Response.json(data);
      await assert.rejects(testGeminiKey(`AIza-malformed-${JSON.stringify(data)}`), /invalid model list/);
    }
  } finally { globalThis.fetch = original; }
});

test("authentication and rate-limit errors do not retry another model", async () => {
  const original = globalThis.fetch;
  try {
    for (const status of [403, 429]) {
      let count = 0;
      globalThis.fetch = async () => { count++; return new Response("", { status }); };
      await assert.rejects(testGeminiKey(`AIza-error-${status}`), new RegExp(`HTTP ${status}`));
      assert.equal(count, 1);
    }
  } finally { globalThis.fetch = original; }
});

test("model discovery quota errors preserve offline failover and network errors are explicit", async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => new Response("", { status: url.includes(":generateContent") ? 404 : 429 });
    await assert.rejects(testGeminiKey("AIza-quota"), (error) => error.canFallback && /HTTP 429/.test(error.message));
    globalThis.fetch = async () => { throw new TypeError("network"); };
    await assert.rejects(testGeminiKey("AIza-network"), (error) => error.canFallback && /connection failed/.test(error.message));
  } finally { globalThis.fetch = original; }
});
