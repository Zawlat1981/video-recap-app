import { strict as assert } from "node:assert";
import { test } from "node:test";
import { extraAudioFilters } from "./audioMix.ts";

test("mixes separate voice and background levels with original audio", () => {
  assert.deepEqual(extraAudioFilters(2, 3, 0.12, 1.5), [
    "[2:a]volume=0.12[bgm]",
    "[3:a]volume=1.5[voiceover]",
    "[baseaudio][bgm][voiceover]amix=inputs=3:duration=first:dropout_transition=0:normalize=0[outa]",
  ]);
  assert.deepEqual(extraAudioFilters(-1, -1, 0.12, 1), []);
  assert.match(extraAudioFilters(1, -1, 0, 1).at(-1), /inputs=2/);
});
