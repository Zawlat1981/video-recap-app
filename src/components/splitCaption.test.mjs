import { strict as assert } from "node:assert";
import { test } from "node:test";
import { splitCaptionText } from "./splitCaption.ts";

test("splits long Burmese text at grapheme boundaries across the timeline", () => {
  const text = "မြန်မာစာကို စာတန်းအဖြစ် ပြသရန် ".repeat(9).trim();
  const parts = splitCaptionText(text, 20);
  assert.ok(parts.length > 1);
  assert.equal(parts[0].start, 0);
  assert.equal(parts.at(-1).end, 20);
  for (let i = 1; i < parts.length; i++) assert.equal(parts[i].start, parts[i - 1].end);
  assert.equal(parts.map((part) => part.text).join(" ").replace(/\s+/g, ""), text.replace(/\s+/g, ""));
  assert.ok(parts.every((part) => Array.from(new Intl.Segmenter("my", { granularity: "grapheme" }).segment(part.text)).length <= 70));
});

test("rejects empty text and invalid or too short timelines", () => {
  assert.throws(() => splitCaptionText("  ", 10));
  assert.throws(() => splitCaptionText("text", 0));
  assert.throws(() => splitCaptionText("x".repeat(200), 0.1));
});
