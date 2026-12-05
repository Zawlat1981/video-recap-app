import { strict as assert } from "node:assert";
import { test } from "node:test";
import { copyCompatible, tryStreamCopy } from "./safeStreamCopy.ts";

function fixture() {
  const video = { index: 0, codec_type: "video", codec_name: "h264", width: 1280, height: 720, pix_fmt: "yuv420p",
    sample_aspect_ratio: "1:1", avg_frame_rate: "30/1", r_frame_rate: "30/1", has_b_frames: 0,
    time_base: "1/15360", extradata_hash: "SHA256:video", start_time: "0" };
  const audio = { index: 1, codec_type: "audio", codec_name: "aac", sample_rate: "48000", channels: 2,
    time_base: "1/48000", extradata_hash: "SHA256:audio", start_time: "0" };
  const packets = [
    ...Array.from({ length: 32 }, (_, i) => ({ stream_index: 0, pts_time: String(i / 30), dts_time: String(i / 30), duration_time: String(1 / 30), flags: i % 16 === 0 ? "K_" : "__" })),
    ...Array.from({ length: 50 }, (_, i) => ({ stream_index: 1, pts_time: String(i * 1024 / 48000), dts_time: String(i * 1024 / 48000), duration_time: String(1024 / 48000), flags: "K_" })),
  ];
  return { format: { start_time: "0" }, streams: [video, audio], packets };
}

test("accepts only keyframe and audio-aligned trims with matching output settings", () => {
  const data = fixture();
  assert.ok(copyCompatible(data, 0, 16 / 30, 1280, 720, 30));
  assert.ok(copyCompatible(data, 16 / 30, 32 / 30, 1280, 720, 30));
  assert.equal(copyCompatible(data, 1 / 30, 16 / 30, 1280, 720, 30), null);
  assert.equal(copyCompatible(data, 0, 15 / 30, 1280, 720, 30), null);
  assert.equal(copyCompatible(data, 0, 16 / 30, 1920, 1080, 30), null);
  data.packets.unshift({ stream_index: 1, pts_time: "-0.021333", dts_time: "-0.021333", duration_time: "0.021333", flags: "KD" });
  assert.ok(copyCompatible(data, 16 / 30, 32 / 30, 1280, 720, 30));
});

test("rejects reordered, discontinuous, and incompatible streams", () => {
  const reordered = fixture();
  reordered.streams[0].has_b_frames = 1;
  assert.equal(copyCompatible(reordered, 0, 16 / 30, 1280, 720, 30), null);
  const gap = fixture();
  gap.packets[5].pts_time = "0.5";
  assert.equal(copyCompatible(gap, 0, 16 / 30, 1280, 720, 30), null);
  const missingHash = fixture();
  delete missingHash.streams[1].extradata_hash;
  assert.equal(copyCompatible(missingHash, 0, 16 / 30, 1280, 720, 30), null);
});

test("validates the copied output ends at the requested boundary", () => {
  const data = fixture();
  assert.ok(copyCompatible(data, 0, 16 / 30, 1280, 720, 30));
  assert.equal(copyCompatible(data, 0, 16 / 30, 1280, 720, 30, true), null);
  assert.ok(copyCompatible(data, 0, 32 / 30, 1280, 720, 30, true));
});

test("normalizes concat durations and rejects an overlong copied output", async () => {
  const data = fixture();
  const files = new Map();
  const ffmpeg = {
    async ffprobe(args) { files.set(args.at(-1), JSON.stringify(data)); },
    async readFile(path) { return files.get(path); },
    async writeFile(path, value) { files.set(path, new TextDecoder().decode(value)); },
    async exec() { return 0; },
    async deleteFile(path) { files.set("deleted", path); },
  };
  const clips = [{ start: 0.533333, end: 1.066667 }, { start: 0.533333, end: 1.066667 }];
  assert.equal(await tryStreamCopy(ffmpeg, clips, [2, 2], 1280, 720, 30, new AbortController().signal), true);
  assert.equal(files.get("copy-list.txt").match(/duration 0\.5333333333333333/g).length, 2);
  assert.equal(await tryStreamCopy(ffmpeg, clips.slice(0, 1), [2], 1280, 720, 30, new AbortController().signal), false);
  assert.equal(files.get("deleted"), "output.mp4");
});
