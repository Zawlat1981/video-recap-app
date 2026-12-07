import { strict as assert } from "node:assert";
import { registerHooks } from "node:module";
import { test } from "node:test";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith(".") && !/\.[cm]?[jt]s$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
    return nextResolve(specifier, context);
  },
});
const { generateHybrid } = await import("./hybridEngine.ts");
const { emptyMemory } = await import("../components/aiMemory.ts");

const response = (text) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 });
const setup = (mode = "director") => {
  const memory = emptyMemory();
  memory.storyBible.characters = "Aye: red coat";
  memory.directorRules.rules = "Always use daylight";
  const input = { mode, memory, messages: [{ role: "user", content: "Continue the story" }] };
  const replies = [];
  let notice = 0;
  let offlineInput;
  const options = {
    key: "test-key", online: true, input,
    onReply: (text, source) => replies.push({ text, source }),
    onWarning: () => {},
    onFallback: () => { notice++; },
    offline: async (received, reply) => { offlineInput = received; reply("offline answer"); return received.memory.storyBible; },
  };
  return { input, options, replies, notice: () => notice, offlineInput: () => offlineInput };
};

test("online director saves reply and updates the shared story bible", async () => {
  const original = globalThis.fetch;
  const bodies = [];
  globalThis.fetch = async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    return response(bodies.length === 1 ? "Aye enters." : "CHARACTERS: Aye: blue coat\nLOCATIONS: market\nPLOT: Aye arrives");
  };
  try {
    const s = setup();
    const bible = await generateHybrid(s.options);
    assert.equal(bible.characters, "Aye: blue coat");
    assert.deepEqual(s.replies, [{ text: "Aye enters.", source: "gemini" }]);
    assert.match(bodies[0].systemInstruction.parts[0].text, /red coat/);
    assert.match(bodies[0].systemInstruction.parts[0].text, /daylight/);
    assert.equal(s.offlineInput(), undefined);
  } finally { globalThis.fetch = original; }
});

test("quota and network failures pass the identical input to offline", async () => {
  const original = globalThis.fetch;
  try {
    for (const fetcher of [async () => new Response("", { status: 429 }), async () => { throw new TypeError("network"); }]) {
      globalThis.fetch = fetcher;
      const s = setup();
      await generateHybrid(s.options);
      assert.equal(s.offlineInput(), s.input);
      assert.equal(s.notice(), 1);
      assert.deepEqual(s.replies, [{ text: "offline answer", source: "offline" }]);
    }
  } finally { globalThis.fetch = original; }
});

test("authentication errors are visible; offline and no key bypass Gemini", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response("", { status: 403 });
  try {
    const s = setup();
    await assert.rejects(generateHybrid(s.options), /HTTP 403/);
    assert.equal(s.offlineInput(), undefined);
    for (const changes of [{ key: "" }, { online: false }]) {
      const next = setup();
      await generateHybrid({ ...next.options, ...changes });
      assert.equal(next.offlineInput(), next.input);
    }
  } finally { globalThis.fetch = original; }
});

test("assistant mode does not extract a story bible or use screenplay instructions", async () => {
  const original = globalThis.fetch;
  const bodies = [];
  globalThis.fetch = async (_url, init) => { bodies.push(JSON.parse(init.body)); return response("Hello!"); };
  try {
    const s = setup("assistant");
    assert.deepEqual(await generateHybrid(s.options), s.input.memory.storyBible);
    assert.equal(bodies.length, 1);
    assert.match(bodies[0].systemInstruction.parts[0].text, /personal assistant/);
    assert.doesNotMatch(bodies[0].systemInstruction.parts[0].text, /Scene Summary/);
  } finally { globalThis.fetch = original; }
});

test("a missing offline model preserves the failed request for the caller", async () => {
  const s = setup();
  await assert.rejects(generateHybrid({ ...s.options, online: false, offline: async () => { throw new Error("Download the model"); } }), /Download the model/);
  assert.equal(s.input.messages[0].content, "Continue the story");
});
