import { strict as assert } from "node:assert";
import { registerHooks } from "node:module";
import { test } from "node:test";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith(".") && !/\.[cm]?[jt]s$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
    return nextResolve(specifier, context);
  },
});
const { parseCaptions } = await import("./autoCaptions.ts");

test("sorts and clamps overlapping and excessively long captions, including the last", () => {
  const captions = [
    { start: 101.4, end: 143, text: "nine" },
    { start: 94, end: 143, text: "seven" },
    { start: 98, end: 143, text: "eight" },
    { start: 120, end: 122, text: "next" },
  ];
  assert.deepEqual(parseCaptions(JSON.stringify(captions)), [
    { start: 94, end: 98, text: "seven" },
    { start: 98, end: 101.4, text: "eight" },
    { start: 101.4, end: 109.4, text: "nine" },
    { start: 120, end: 122, text: "next" },
  ]);
  assert.deepEqual(parseCaptions('[{"start":0,"end":20,"text":"last"}]'), [{ start: 0, end: 8, text: "last" }]);
});

test("rejects duplicate starts instead of creating zero-length captions", () => {
  assert.throws(() => parseCaptions('[{"start":1,"end":2,"text":"one"},{"start":1,"end":3,"text":"two"}]'), /duplicate start times/);
});
