import { strict as assert } from "node:assert";
import { test } from "node:test";
import { CHAT_KEY, contextMessages, loadChat, saveChat } from "./aiChat.ts";

const message = (id, role, content) => ({ id, role, content, createdAt: 1 });
const storage = () => {
  const values = new Map();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key), values };
};

test("persists, restores and clears chat history", () => {
  const store = storage();
  const messages = [message("1", "user", "A story"), message("2", "assistant", "Scene 1")];
  assert.equal(saveChat(store, messages), "");
  assert.deepEqual(loadChat(store), messages);
  assert.equal(saveChat(store, []), "");
  assert.equal(store.values.has(CHAT_KEY), false);
});

test("ignores corrupt history and reports storage failures", () => {
  const store = storage();
  store.setItem(CHAT_KEY, JSON.stringify([message("1", "user", "ok"), { role: "system" }, null]));
  assert.deepEqual(loadChat(store), [message("1", "user", "ok")]);
  store.setItem(CHAT_KEY, "{broken");
  assert.deepEqual(loadChat(store), []);
  assert.match(saveChat({ ...store, setItem: () => { throw new Error("quota"); } }, [message("1", "user", "x")]), /quota/);
});

test("limits model context to recent messages and a character budget", () => {
  const many = Array.from({ length: 12 }, (_, i) => message(String(i), i % 2 ? "assistant" : "user", `m${i}`));
  assert.deepEqual(contextMessages(many).map((m) => m.content), ["m4", "m5", "m6", "m7", "m8", "m9", "m10", "m11"]);
  const long = [message("1", "assistant", "a".repeat(3900)), message("2", "user", "b".repeat(500))];
  assert.deepEqual(contextMessages(long).map((m) => m.content.length), [500]);
  assert.equal(contextMessages([message("1", "user", "c".repeat(9000))]).length, 1);
});
