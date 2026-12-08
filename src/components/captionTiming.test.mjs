import { strict as assert } from "node:assert";
import { test } from "node:test";
import { activeCaptionIndex, captionVisibility } from "./captionTiming.ts";

test("only the first active nonempty caption is visible and end times are exclusive", () => {
  const captions = [
    { start: 1, end: 3, text: "first" },
    { start: 2, end: 4, text: "overlap" },
    { start: 4, end: 5, text: "next" },
    { start: 0, end: 10, text: " " },
  ];
  assert.deepEqual([0, 1, 2.5, 3, 4, 5].map((time) => activeCaptionIndex(captions, time)), [-1, 0, 0, 1, 2, -1]);
  assert.equal(activeCaptionIndex(captions, null), -1);
  assert.deepEqual(captionVisibility(captions), [[{ start: 1, end: 3 }], [{ start: 3, end: 4 }], [{ start: 4, end: 5 }], []]);
});

test("a lower-priority caption resumes after an overlapping caption ends", () => {
  const captions = [
    { start: 2, end: 3, text: "priority" },
    { start: 0, end: 5, text: "long" },
    { start: 5, end: 5, text: "invalid" },
  ];
  assert.deepEqual(captionVisibility(captions), [[{ start: 2, end: 3 }], [{ start: 0, end: 2 }, { start: 3, end: 5 }], []]);
  for (const time of [0, 1.99, 2, 2.99, 3, 4.99, 5]) {
    const index = activeCaptionIndex(captions, time);
    assert.equal(captionVisibility(captions).findIndex((spans) => spans.some((span) => span.start <= time && time < span.end)), index);
  }
});
