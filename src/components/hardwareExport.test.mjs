import { strict as assert } from "node:assert";
import { registerHooks } from "node:module";
import { test } from "node:test";

const modules = {
  mediabunny: `
    export const ALL_FORMATS = [];
    export class BlobSource { constructor(blob) { this.blob = blob; } }
    export class Input {
      async getPrimaryVideoTrack() { return { canDecode: async () => true }; }
      dispose() { globalThis.testExport.disposed++; }
    }
    export class VideoSampleSink {
      async *samplesAtTimestamps(times) {
        for (const time of times) yield {
          displayWidth: 100, displayHeight: 100,
          draw(ctx) { ctx.drawImage({ label: "video" }, time, 0); },
          close() {},
        };
      }
    }
  `,
  "mp4-muxer": `
    export class ArrayBufferTarget { constructor() { this.buffer = new ArrayBuffer(1); } }
    export class Muxer { addVideoChunk() {} finalize() {} }
  `,
};
registerHooks({
  resolve(specifier, context, next) {
    if (modules[specifier]) return { url: `data:text/javascript,${encodeURIComponent(modules[specifier])}`, shortCircuit: true };
    if (specifier.startsWith(".") && !/\.[cm]?[jt]s$/.test(specifier)) return next(`${specifier}.ts`, context);
    return next(specifier, context);
  },
});
const { renderHardwareVideo } = await import("./hardwareExport.ts");

function setup() {
  globalThis.testExport = { frames: [], disposed: 0, closed: 0, draws: [] };
  const state = globalThis.testExport;
  const ctx = {
    filter: "none",
    drawImage(image, ...args) { state.draws.push({ label: image.label, args }); },
  };
  globalThis.document = { createElement: () => ({ getContext: () => ctx }) };
  globalThis.createImageBitmap = async () => ({ label: "photo", close() { state.closed++; } });
  globalThis.VideoFrame = class {
    constructor(canvas, options) { this.options = options; this.draws = state.draws.splice(0); }
    close() {}
  };
  globalThis.VideoEncoder = class {
    static async isConfigSupported(config) { return { supported: true, config }; }
    constructor() { this.state = "unconfigured"; this.encodeQueueSize = 0; }
    configure() { this.state = "configured"; }
    encode(frame) { state.frames.push(frame); }
    async flush() {}
    close() { this.state = "closed"; }
  };
  return state;
}

test("hardware rendering supports photo and video clips, zoom and timed overlays", async () => {
  const state = setup();
  const photo = { id: "p", file: new Blob(), start: 0, end: 2, photo: { duration: 2, zoom: true } };
  const video = { id: "v", file: new Blob(), start: 0, end: 1 };
  const caption = { start: 1, end: 3, text: "caption", preset: "custom", x: 50, y: 80 };
  const progress = [];
  await renderHardwareVideo({
    clips: [photo, video], durations: [2, 1], photoInputs: [new Blob(["image"]), null],
    width: 100, height: 100, fps: 2, speed: 1,
    overlays: [{ caption, canvas: { label: "caption", width: 20, height: 10 } }],
    watermark: { canvas: { label: "logo" }, x: 0, y: 0 }, colorFilter: null,
    signal: new AbortController().signal, onProgress: (value) => progress.push(value),
  });
  assert.equal(state.frames.length, 6);
  assert.deepEqual(state.frames.map((frame) => frame.options.timestamp), [0, 500000, 1000000, 1500000, 2000000, 2500000]);
  assert.deepEqual(state.frames[0].draws.map((draw) => draw.label), ["photo", "logo"]);
  assert.deepEqual(state.frames[2].draws.map((draw) => draw.label), ["photo", "caption", "logo"]);
  assert.ok(state.frames[3].draws[0].args[2] > state.frames[0].draws[0].args[2]);
  assert.deepEqual(state.frames[4].draws.map((draw) => draw.label), ["video", "caption", "logo"]);
  assert.equal(state.closed, 1);
  assert.equal(state.disposed, 1);
  assert.equal(progress.at(-1), 1);
});

test("cancelling a photo export closes the decoded image", async () => {
  const state = setup();
  const controller = new AbortController();
  await assert.rejects(renderHardwareVideo({
    clips: [{ id: "p", file: new Blob(), start: 0, end: 2, photo: { duration: 2, zoom: false } }],
    durations: [2], photoInputs: [new Blob(["image"])], width: 100, height: 100, fps: 2, speed: 1,
    overlays: [], watermark: null, colorFilter: null, signal: controller.signal,
    onProgress: () => controller.abort(),
  }), { name: "AbortError" });
  assert.equal(state.closed, 1);
});
