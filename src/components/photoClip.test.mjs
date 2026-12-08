import { strict as assert } from "node:assert";
import { test } from "node:test";
import { drawPhoto } from "./photoClip.ts";

test("framing draws the full photo, black bars or positioned crop", () => {
  const calls = [];
  const ctx = {
    fillRect: (...args) => calls.push(["fill", ...args]),
    drawImage: (...args) => calls.push(["image", ...args.slice(1)]),
    save() {}, restore() {},
  };
  const image = { naturalWidth: 100, naturalHeight: 200 };
  const photo = { duration: 5, zoom: false, framing: "blur", positionX: 35, positionY: 35 };
  drawPhoto(ctx, image, 400, 200, photo);
  assert.equal(calls.filter(([kind]) => kind === "image").length, 2);
  assert.deepEqual(calls.at(-1), ["image", 150, 0, 100, 200]);
  calls.length = 0;
  drawPhoto(ctx, image, 400, 200, { ...photo, framing: "fit" });
  assert.deepEqual(calls, [["fill", 0, 0, 400, 200], ["image", 150, 0, 100, 200]]);
  calls.length = 0;
  drawPhoto(ctx, image, 400, 200, { ...photo, framing: "fill", positionY: 0 });
  assert.deepEqual(calls.at(-1), ["image", 0, -0, 400, 800]);
  calls.length = 0;
  drawPhoto(ctx, image, 400, 200, { ...photo, framing: "fill", positionY: 100 });
  assert.deepEqual(calls.at(-1), ["image", 0, -600, 400, 800]);
});
