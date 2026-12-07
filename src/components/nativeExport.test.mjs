import { strict as assert } from "node:assert";
import { registerHooks } from "node:module";
import { test } from "node:test";

registerHooks({ resolve(specifier, context, next) {
  return next(specifier.startsWith(".") && !/\.[cm]?[jt]s$/.test(specifier) ? `${specifier}.ts` : specifier, context);
} });
const { saveNativeVideo } = await import("./nativeExport.ts");

class Reader {
  readAsDataURL(blob) {
    blob.arrayBuffer().then((bytes) => { this.result = `data:application/octet-stream;base64,${Buffer.from(bytes).toString("base64")}`; this.onload(); });
  }
}
globalThis.FileReader = Reader;

test("saves large videos in ordered chunks and reports the native filename", async () => {
  const chunks = [];
  const bridge = {
    hasStoragePermission: () => true,
    beginSave: (name, type) => { assert.equal(type, "video/mp4"); return "{}"; },
    appendSave: (chunk) => { chunks.push(Buffer.from(chunk, "base64")); return "{}"; },
    finishSave: () => '{"name":"ClipNest-test.mp4"}',
    abortSave: () => { throw new Error("unexpected abort"); },
  };
  const bytes = Buffer.alloc(800000, 42);
  assert.equal(await saveNativeVideo(bridge, new Blob([bytes], { type: "video/mp4" }), "video.mp4"), "ClipNest-test.mp4");
  assert.equal(chunks.length, 2);
  assert.deepEqual(Buffer.concat(chunks), bytes);
});

test("aborts an incomplete save on native write error", async () => {
  let aborted = false;
  const bridge = {
    hasStoragePermission: () => true,
    beginSave: () => "{}",
    appendSave: () => '{"error":"disk full"}',
    finishSave: () => "{}",
    abortSave: () => { aborted = true; },
  };
  await assert.rejects(saveNativeVideo(bridge, new Blob(["video"], { type: "video/mp4" }), "video.mp4"), /disk full/);
  assert.equal(aborted, true);
});
