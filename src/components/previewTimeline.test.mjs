import { strict as assert } from "node:assert";
import { test } from "node:test";
import { previewTimelineTime } from "./previewTimeline.ts";

test("maps photo and trimmed video preview positions to export timeline time", () => {
  const clips = [
    { id: "p", start: 0, end: 5 },
    { id: "v", start: 2, end: null },
    { id: "q", start: 0, end: 2 },
  ];
  assert.equal(previewTimelineTime(clips, 1, 4, 1, new Map()), 7);
  assert.equal(previewTimelineTime(clips, 2, 1, 2, new Map([["v", 8]])), 6);
  assert.equal(previewTimelineTime(clips, 2, 1, 1, new Map()), null);
});
