import { ALL_FORMATS, BlobSource, Input, VideoSampleSink } from "mediabunny";
import { ArrayBufferTarget, Muxer } from "mp4-muxer";
import type { Caption, Clip } from "./editorDraft";
import { activeCaptionIndex } from "./captionTiming";

type Overlay = { caption: Caption; canvas: HTMLCanvasElement };
type HardwareOptions = {
  clips: Clip[];
  durations: number[];
  photoInputs: (Blob | null)[];
  width: number;
  height: number;
  fps: number;
  speed: number;
  overlays: Overlay[];
  watermark: { canvas: HTMLCanvasElement; x: number; y: number } | null;
  colorFilter: string | null;
  signal: AbortSignal;
  onProgress: (progress: number) => void;
};

function throwIfCancelled(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException("Export cancelled.", "AbortError");
}

export async function renderHardwareVideo(options: HardwareOptions): Promise<Uint8Array> {
  const { clips, durations, photoInputs, width, height, fps, speed, overlays, watermark, colorFilter, signal, onProgress } = options;
  const overlayCaptions = overlays.map(({ caption }) => caption);
  if (typeof VideoEncoder === "undefined" || typeof VideoFrame === "undefined") throw new Error("WebCodecs is unavailable.");
  const config: VideoEncoderConfig = {
    codec: "avc1.420033",
    width,
    height,
    bitrate: Math.max(2_000_000, Math.round(width * height * fps * 0.1)),
    framerate: fps,
    hardwareAcceleration: "prefer-hardware",
    avc: { format: "avc" },
  };
  const support = await VideoEncoder.isConfigSupported(config);
  if (!support.supported || support.config?.hardwareAcceleration !== "prefer-hardware") {
    throw new Error("Hardware-preferred H.264 encoding is unavailable.");
  }
  throwIfCancelled(signal);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas rendering is unavailable.");
  const context = ctx;
  if (colorFilter) {
    if (!("filter" in ctx)) throw new Error("Canvas color filters are unavailable.");
    ctx.filter = colorFilter;
    if (ctx.filter === "none") throw new Error("Canvas color filters are unavailable.");
    ctx.filter = "none";
  }
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({ target, video: { codec: "avc", width, height, frameRate: fps }, fastStart: "in-memory" });
  let encoderError: Error | undefined;
  const encoder = new VideoEncoder({
    output: (chunk, metadata) => {
      try { muxer.addVideoChunk(chunk, metadata); }
      catch (error) { encoderError = error instanceof Error ? error : new Error(String(error)); }
    },
    error: (error) => { encoderError = error; },
  });
  const totalSource = clips.reduce((sum, clip, i) => sum + Math.min(clip.end ?? durations[i], durations[i]) - clip.start, 0);
  const frameCount = Math.ceil(totalSource / speed * fps);
  let frame = 0;
  let offset = 0;
  async function encodeFrame() {
    const time = frame / fps;
    const currentOverlay = overlays[activeCaptionIndex(overlayCaptions, time)];
    if (currentOverlay) {
      const { caption, canvas: overlay } = currentOverlay;
      const pop = caption.preset === "shake-pop" ? 1 + 0.12 * Math.exp(-8 * Math.max(0, time - caption.start)) : 1;
      const w = overlay.width * pop;
      const h = overlay.height * pop;
      const x = (width - w) * caption.x / 100 + (caption.preset === "shake-pop" ? Math.sin(time * 60) * 8 : 0);
      context.drawImage(overlay, x, (height - h) * caption.y / 100, w, h);
    }
    if (watermark) context.drawImage(watermark.canvas, watermark.x, watermark.y);
    const videoFrame = new VideoFrame(canvas, { timestamp: Math.round(frame * 1_000_000 / fps), duration: Math.round(1_000_000 / fps) });
    try { encoder.encode(videoFrame, { keyFrame: frame % (fps * 2) === 0 }); }
    finally { videoFrame.close(); }
    frame++;
    if (encoderError) throw encoderError;
    if (encoder.encodeQueueSize > 8) await encoder.flush();
    onProgress(frame / frameCount);
  }
  try {
    encoder.configure(config);
    for (let i = 0; i < clips.length; i++) {
      throwIfCancelled(signal);
      const clip = clips[i];
      const length = Math.min(clip.end ?? durations[i], durations[i]) - clip.start;
      const endFrame = Math.min(frameCount, Math.ceil((offset + length) / speed * fps));
      if (clip.photo) {
        const photo = photoInputs[i];
        if (!photo) throw new Error(`Photo ${i + 1} is unavailable for hardware export.`);
        const bitmap = await createImageBitmap(photo);
        try {
          while (frame < endFrame) {
            throwIfCancelled(signal);
            const sourceTime = clip.start + (frame / fps * speed - offset);
            const zoom = clip.photo.zoom ? 1 + 0.1 * Math.min(sourceTime / clip.photo.duration, 1) : 1;
            ctx.drawImage(bitmap, (width - width * zoom) / 2, (height - height * zoom) / 2, width * zoom, height * zoom);
            await encodeFrame();
          }
        } finally { bitmap.close(); }
        offset += length;
        continue;
      }
      const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(clip.file) });
      try {
        const track = await input.getPrimaryVideoTrack();
        if (!track || !await track.canDecode()) throw new Error(`Clip ${i + 1} cannot be decoded by WebCodecs.`);
        const sink = new VideoSampleSink(track);
        const firstFrame = frame;
        function* timestamps() {
          for (let index = firstFrame; index < endFrame; index++) {
            yield clip.start + (index / fps * speed - offset);
          }
        }
        for await (const sample of sink.samplesAtTimestamps(timestamps())) {
          throwIfCancelled(signal);
          if (!sample) throw new Error(`No video frame for clip ${i + 1}.`);
          try {
            const scale = Math.max(width / sample.displayWidth, height / sample.displayHeight);
            const drawWidth = sample.displayWidth * scale;
            const drawHeight = sample.displayHeight * scale;
            if (colorFilter) ctx.filter = colorFilter;
            sample.draw(ctx, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight);
            if (colorFilter) ctx.filter = "none";
          } finally { sample.close(); }
          await encodeFrame();
        }
        if (frame !== endFrame) throw new Error(`Clip ${i + 1} ended before the selected range.`);
      } finally { input.dispose(); }
      offset += length;
    }
    await encoder.flush();
    throwIfCancelled(signal);
    if (encoderError) throw encoderError;
    muxer.finalize();
    return new Uint8Array(target.buffer);
  } finally { if (encoder.state !== "closed") encoder.close(); }
}
