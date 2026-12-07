import { strict as assert } from "node:assert";
import { test } from "node:test";
import { appendLine, emptyMemory, extractionMessages, learnFromUser, loadMemory, memoryPrompt, MEMORY_KEY, parseBible, saveMemory, SECTION_CHARS } from "./aiMemory.ts";

const storage = () => {
  const values = new Map();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key), values };
};
const msg = (id, role, content) => ({ id, role, content, createdAt: 1 });

test("persists, restores and clears memory", () => {
  const store = storage();
  const memory = { ...emptyMemory(), chatHistory: [msg("1", "user", "hi")] };
  memory.storyBible.characters = "Aye: red jacket";
  memory.directorRules.rules = "- always moody lighting";
  assert.equal(saveMemory(store, memory), "");
  assert.deepEqual(loadMemory(store), memory);
  assert.equal(saveMemory(store, emptyMemory()), "");
  assert.equal(store.values.has(MEMORY_KEY), false);
});

test("migrates the legacy chat once and does not resurrect cleared chats", () => {
  const store = storage();
  store.setItem("clipnest-ai-script-chat-v1", JSON.stringify([msg("1", "user", "old"), { role: "x" }]));
  const loaded = loadMemory(store);
  assert.deepEqual(loaded.chatHistory, [msg("1", "user", "old")]);
  saveMemory(store, emptyMemory());
  assert.deepEqual(loadMemory(store).chatHistory, []);
});

test("handles corrupt data and storage failures", () => {
  const store = storage();
  store.setItem(MEMORY_KEY, "{broken");
  assert.deepEqual(loadMemory(store), emptyMemory());
  assert.match(saveMemory({ ...store, setItem: () => { throw new Error("quota"); } }, { ...emptyMemory(), chatHistory: [msg("1", "user", "x")] }), /quota/);
  assert.match(saveMemory(undefined, emptyMemory()), /unavailable/);
});

test("memoryPrompt includes only filled sections", () => {
  assert.equal(memoryPrompt(emptyMemory()), "");
  const m = emptyMemory();
  m.storyBible.characters = "Aye: red jacket";
  m.directorRules.lessons = "- shorter scenes";
  const prompt = memoryPrompt(m);
  assert.match(prompt, /Characters: Aye: red jacket/);
  assert.match(prompt, /Lessons learned:\n- shorter scenes/);
  assert.doesNotMatch(prompt, /Locations/);
});

test("learns rules and lessons, dedupes and caps", () => {
  let rules = learnFromUser(emptyMemory().directorRules, "Always describe lighting in moody tones");
  assert.match(rules.rules, /moody/);
  rules = learnFromUser(rules, "Change the jacket to red");
  assert.match(rules.lessons, /jacket/);
  assert.equal(learnFromUser(rules, "Write the next scene"), rules);
  assert.equal(appendLine("- a", "A"), "- a");
  let text = "";
  for (let i = 0; i < 50; i++) text = appendLine(text, `line ${i} ${"x".repeat(150)}`);
  assert.ok(text.length <= SECTION_CHARS);
  assert.match(text, /line 49/);
});

test("parseBible updates sections and ignores truncated or missing ones", () => {
  const prev = { characters: "A".repeat(400), locations: "Old town", plot: "Old plot" };
  const next = parseBible("CHARACTERS: short\nLOCATIONS: New harbor\nPLOT: New plot", prev);
  assert.equal(next.characters, prev.characters);
  assert.equal(next.locations, "New harbor");
  assert.equal(next.plot, "New plot");
  assert.deepEqual(parseBible("nonsense", prev), prev);
  assert.equal(extractionMessages(prev, "u", "r")[1].role, "user");
});
