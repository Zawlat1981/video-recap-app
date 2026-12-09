import { strict as assert } from "node:assert";
import { test } from "node:test";
import { activeCaptionIndex, captionVisibility } from "./captionTiming.ts";

test("the latest-starting active nonempty caption is visible and end times are exclusive", () => {
  const captions = [
    { start: 1, end: 3, text: "first" },
    { start: 2, end: 4, text: "overlap" },
    { start: 4, end: 5, text: "next" },
    { start: 0, end: 10, text: " " },
  ];
  assert.deepEqual([0, 1, 2.5, 3, 4, 5].map((time) => activeCaptionIndex(captions, time)), [-1, 0, 1, 1, 2, -1]);
  assert.equal(activeCaptionIndex(captions, null), -1);
  assert.deepEqual(captionVisibility(captions), [[{ start: 1, end: 2 }], [{ start: 2, end: 4 }], [{ start: 4, end: 5 }], []]);
});

test("equal starts use the first caption consistently in preview and export", () => {
  const captions = [
    { start: 2, end: 4, text: "first" },
    { start: 2, end: 5, text: "second" },
    { start: 1, end: 6, text: "older" },
  ];
  assert.deepEqual(captionVisibility(captions), [[{ start: 2, end: 4 }], [{ start: 4, end: 5 }], [{ start: 1, end: 2 }, { start: 5, end: 6 }]]);
  for (const time of [1, 2, 4, 5, 6]) {
    assert.equal(captionVisibility(captions).findIndex((spans) => spans.some((span) => span.start <= time && time < span.end)), activeCaptionIndex(captions, time));
  }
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
