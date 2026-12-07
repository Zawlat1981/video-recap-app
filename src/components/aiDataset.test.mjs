import { strict as assert } from "node:assert";
import { test } from "node:test";
import { addExample, anonymize, buildExample, DATASET_KEY, loadExamples, loadShareOptIn, MAX_EXAMPLES, redact, saveExamples, saveShareOptIn, toJsonl } from "./aiDataset.ts";

const storage = () => {
  const values = new Map();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key), values };
};
const example = (id) => buildExample(id, "SYS", [{ role: "user", content: "idea" }, { role: "assistant", content: "scene" }], "- always moody\n- red jacket", 5);

test("builds fine-tuning pairs with rules", () => {
  const ex = example("a");
  assert.deepEqual(ex.messages.map((m) => m.role), ["system", "user", "assistant"]);
  assert.deepEqual(ex.directorRules, ["always moody", "red jacket"]);
});

test("dedupes by id, caps, persists and clears", () => {
  let list = addExample(addExample([], example("a")), example("a"));
  assert.equal(list.length, 1);
  for (let i = 0; i < MAX_EXAMPLES + 5; i++) list = addExample(list, example(`x${i}`));
  assert.equal(list.length, MAX_EXAMPLES);
  const store = storage();
  assert.equal(saveExamples(store, DATASET_KEY, list), "");
  assert.equal(loadExamples(store, DATASET_KEY).length, MAX_EXAMPLES);
  saveExamples(store, DATASET_KEY, []);
  assert.equal(store.values.has(DATASET_KEY), false);
});

test("ignores corrupt data and reports save failures", () => {
  const store = storage();
  store.setItem(DATASET_KEY, JSON.stringify([example("a"), { id: "b" }, null]));
  assert.equal(loadExamples(store, DATASET_KEY).length, 1);
  store.setItem(DATASET_KEY, "{bad");
  assert.deepEqual(loadExamples(store, DATASET_KEY), []);
  assert.match(saveExamples({ ...store, setItem: () => { throw new Error("quota"); } }, DATASET_KEY, [example("a")]), /quota/);
});

test("share opt-in is off by default", () => {
  const store = storage();
  assert.equal(loadShareOptIn(store), false);
  saveShareOptIn(store, true);
  assert.equal(loadShareOptIn(store), true);
  saveShareOptIn(store, false);
  assert.equal(loadShareOptIn(store), false);
});

test("anonymizes identifiers and exports one JSON object per line", () => {
  assert.equal(redact("mail a.b@x.com or +95 9 123 456 789 see https://x.y/z"), "mail [email] or [number] see [link]");
  const ex = { ...example("a"), messages: [{ role: "system", content: "a@b.com" }, { role: "user", content: "a@b.com" }, { role: "assistant", content: "ok" }] };
  const anon = anonymize(ex);
  assert.equal(anon.messages[0].content, "a@b.com");
  assert.equal(anon.messages[1].content, "[email]");
  const lines = toJsonl([example("a"), example("b")]).trim().split("\n");
  assert.equal(lines.length, 2);
  assert.deepEqual(Object.keys(JSON.parse(lines[0])), ["messages", "directorRules", "timestamp"]);
  assert.equal(toJsonl([]), "");
});
