import { strict as assert } from "node:assert";
import { test } from "node:test";
import { parseWatermark, WATERMARK_DEFAULTS, watermarkPosition } from "./watermark.ts";

const logo = { ...WATERMARK_DEFAULTS, dataUrl: "data:image/png;base64,ZmFrZQ==" };

test("saved PNG/JPG logos and settings are validated before use", () => {
  assert.deepEqual(parseWatermark(JSON.stringify(logo)), logo);
  assert.equal(parseWatermark(JSON.stringify({ ...logo, dataUrl: "data:image/jpeg;base64,ZmFrZQ==" })).size, 14);
  for (const invalid of [
    { ...logo, dataUrl: "data:image/svg+xml;base64,ZmFrZQ==" },
    { ...logo, corner: "center" },
    { ...logo, size: 36 },
    { ...logo, opacity: 19 },
    { ...logo, marginX: -1 },
  ]) assert.throws(() => parseWatermark(JSON.stringify(invalid)), /Invalid saved logo/);
});

test("corners and margins position the logo relative to the output frame", () => {
  assert.deepEqual(watermarkPosition(1000, 500, 140, 70, logo), { x: 830, y: 15 });
  assert.deepEqual(watermarkPosition(1000, 500, 140, 70, { ...logo, corner: "top-left" }), { x: 30, y: 15 });
  assert.deepEqual(watermarkPosition(1000, 500, 140, 70, { ...logo, corner: "bottom-left" }), { x: 30, y: 415 });
  assert.deepEqual(watermarkPosition(500, 1000, 70, 35, { ...logo, corner: "bottom-right", marginX: 10, marginY: 20 }), { x: 380, y: 765 });
});
