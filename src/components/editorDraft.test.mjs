import { strict as assert } from "node:assert";
import { test } from "node:test";
import { createProjectClip, moveProjectClip, replaceProjectClip, validPhotoDuration } from "./editorDraft.ts";
import { applyCaptionStyle } from "./captionStyle.ts";

const clip = (id) => ({ id, sourceId: id, file: new File([id], `${id}.mp4`), start: 1, end: 2, rangeStart: 1, rangeEnd: 2 });
const ids = (state) => state.clips.map((item) => item.id);

test("replacing one clip resets only its trim and preserves other clips and selection", () => {
  const state = { clips: [clip("a"), clip("b"), clip("c")], selected: 1 };
  const file = new File(["new"], "new.mp4");
  const result = replaceProjectClip(state, "c", file, "new");
  assert.deepEqual(ids(result), ["a", "b", "new"]);
  assert.equal(result.selected, 1);
  assert.equal(result.clips[0], state.clips[0]);
  assert.equal(result.clips[1], state.clips[1]);
  assert.deepEqual(result.clips[2], { id: "new", sourceId: "new", file, start: 0, end: null, rangeStart: 0, rangeEnd: null });
  assert.equal(replaceProjectClip(state, "missing", file, "new"), null);
  assert.deepEqual(ids(replaceProjectClip({ clips: [], selected: 0 }, undefined, file, "new")), ["new"]);
});

test("moving to a position keeps the selected clip selected in both directions", () => {
  const state = { clips: [clip("a"), clip("b"), clip("c"), clip("d")], selected: 1 };
  const forward = moveProjectClip(state, 0, 3);
  assert.deepEqual(ids(forward), ["b", "c", "d", "a"]);
  assert.equal(forward.selected, 0);
  const back = moveProjectClip(state, 3, 0);
  assert.deepEqual(ids(back), ["d", "a", "b", "c"]);
  assert.equal(back.selected, 2);
  const selected = moveProjectClip(state, 1, 3);
  assert.equal(selected.selected, 3);
  assert.equal(moveProjectClip(state, 0, 0), null);
  assert.equal(moveProjectClip(state, 4, 0), null);
});

test("images are initialized as photo clips and replacement resets photo settings", () => {
  const photo = new File(["image"], "photo.jpg", { type: "image/jpeg" });
  const created = createProjectClip(photo, "p");
  assert.deepEqual(created.photo, { duration: 5, zoom: false, framing: "blur", positionX: 35, positionY: 35 });
  assert.equal(created.end, 5);
  const video = new File(["video"], "video.mp4", { type: "video/mp4" });
  assert.equal(replaceProjectClip({ clips: [created], selected: 0 }, "p", video, "v").clips[0].photo, undefined);
  assert.ok(createProjectClip(new File(["x"], "photo.PNG"), "p2").photo);
  assert.ok(createProjectClip(new File(["x"], "phone.HEIC", { type: "application/octet-stream" }), "p3").photo);
});

test("photo durations accept 1 through 120 seconds", () => {
  for (const value of [1, 1.5, 5, 15, 25, 30, 120]) assert.equal(validPhotoDuration(value), true);
  for (const value of [0, 121, NaN, "5"]) assert.equal(validPhotoDuration(value), false);
});

test("applying one subtitle's complete style preserves every subtitle's identity, text and timing", () => {
  const first = {
    id: "a", text: "First", start: 0, end: 2, size: 40, fontWeight: 600, preset: "custom",
    color: "#123456", outline: true, outlineColor: "#abcdef", outlineWidth: 4, shadow: true,
    background: true, backgroundColor: "#654321", backgroundOpacity: 70, width: 75, x: 30, y: 85,
  };
  const second = {
    ...first, id: "b", text: "Second", start: 2, end: 5, size: 22, fontWeight: 400,
    preset: "black-box", color: "#ffffff", outline: false, outlineColor: "#000000", outlineWidth: 1,
    shadow: false, background: false, backgroundColor: "#000000", backgroundOpacity: 20, width: 90, x: 50, y: 60,
  };
  const result = applyCaptionStyle([first, second], first);
  assert.deepEqual(result, [first, { ...first, id: "b", text: "Second", start: 2, end: 5 }]);
  assert.equal(second.fontWeight, 400);
});
