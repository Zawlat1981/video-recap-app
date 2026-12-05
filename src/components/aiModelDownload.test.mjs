import { strict as assert } from "node:assert";
import { test } from "node:test";
import { modelDownloadResponse } from "./aiModelDownload.ts";

test("streams model bytes with a known length and progress", async () => {
  const progress = [];
  const response = modelDownloadResponse(new Response(new Uint8Array([1, 2, 3])), 3, (n) => progress.push(n));
  assert.equal(response.headers.get("Content-Length"), "3");
  assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [1, 2, 3]);
  assert.deepEqual(progress, [3]);
});

test("rejects unsuccessful or truncated model downloads", async () => {
  assert.throws(() => modelDownloadResponse(new Response(null, { status: 503 }), 3, () => {}), /503/);
  const response = modelDownloadResponse(new Response(new Uint8Array([1, 2])), 3, () => {});
  await assert.rejects(response.arrayBuffer(), /incomplete/);
});
