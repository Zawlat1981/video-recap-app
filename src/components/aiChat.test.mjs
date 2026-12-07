import { strict as assert } from "node:assert";
import { test } from "node:test";
import { contextMessages } from "./aiChat.ts";

const message = (id, role, content) => ({ id, role, content, createdAt: 1 });

test("limits model context to recent messages and a character budget", () => {
  const many = Array.from({ length: 12 }, (_, i) => message(String(i), i % 2 ? "assistant" : "user", `m${i}`));
  assert.deepEqual(contextMessages(many).map((m) => m.content), ["m6", "m7", "m8", "m9", "m10", "m11"]);
  const long = [message("1", "assistant", "a".repeat(3900)), message("2", "user", "b".repeat(500))];
  assert.deepEqual(contextMessages(long).map((m) => m.content.length), [500]);
  assert.equal(contextMessages([message("1", "user", "c".repeat(9000))]).length, 1);
});

test("starts truncated conversation history with a user turn", () => {
  const history = Array.from({ length: 7 }, (_, i) => message(String(i), i % 2 ? "assistant" : "user", `m${i}`));
  assert.deepEqual(contextMessages(history).map((m) => m.content), ["m2", "m3", "m4", "m5", "m6"]);
});
