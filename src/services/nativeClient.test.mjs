import assert from "node:assert/strict";
import test from "node:test";
import { createNativeClient, isNativeAndroid, NATIVE_MISSING } from "./nativeClient.ts";

test("detects the Android bridge or Capacitor platform, not plain browsers", () => {
  assert.equal(isNativeAndroid({}), false);
  assert.equal(isNativeAndroid({ Capacitor: { getPlatform: () => "web" } }), false);
  assert.equal(isNativeAndroid({ Capacitor: { getPlatform: () => "android" } }), true);
  assert.equal(isNativeAndroid({ NativeLLM: { request() {} } }), true);
});

test("routes requests and callbacks (progress, token, result, error)", async () => {
  const win = {};
  win.NativeLLM = {
    request(id, method, args) {
      const payload = JSON.parse(args);
      queueMicrotask(() => {
        if (method === "download") {
          win.NativeLLMCallback(id, "progress", JSON.stringify({ loaded: 50, total: 100 }));
          win.NativeLLMCallback(id, "result", "{}");
        } else if (method === "generate") {
          win.NativeLLMCallback(id, "token", JSON.stringify("hi"));
          win.NativeLLMCallback(id, "result", JSON.stringify(`echo:${payload.maxTokens}`));
        } else win.NativeLLMCallback(id, "error", JSON.stringify("boom"));
      });
    },
  };
  const client = createNativeClient(win);
  const progress = [];
  const tokens = [];
  await client.call("download", {}, { onProgress: ({ loaded }) => progress.push(loaded) });
  assert.deepEqual(progress, [50]);
  assert.equal(await client.call("generate", { maxTokens: 7 }, { onToken: (token) => tokens.push(token) }), "echo:7");
  assert.deepEqual(tokens, ["hi"]);
  await assert.rejects(client.call("other"), /boom/);
});

test("reports a missing bridge", async () => {
  await assert.rejects(createNativeClient({}).call("status"), new Error(NATIVE_MISSING));
});
