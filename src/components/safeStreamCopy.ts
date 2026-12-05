import type { FFmpeg } from "@ffmpeg/ffmpeg";
import type { Clip } from "./editorDraft";

type Stream = {
  index: number; codec_type: string; codec_name: string; width?: number; height?: number;
  pix_fmt?: string; sample_aspect_ratio?: string; avg_frame_rate?: string; r_frame_rate?: string;
  has_b_frames?: number; time_base?: string; sample_rate?: string; channels?: number;
  channel_layout?: string; extradata_hash?: string; profile?: string; level?: number;
  start_time?: string; side_data_list?: unknown[];
};
type Packet = { stream_index: number; pts_time: string; dts_time: string; duration_time: string; flags: string };
type FileInfo = { format?: { start_time?: string }; streams?: Stream[]; packets?: Packet[] };

const near = (a: number, b: number) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < 0.000002;

function rate(value: string | undefined) {
  const [a, b] = (value ?? "").split("/").map(Number);
  return b > 0 ? a / b : NaN;
}

export function copyCompatible(info: FileInfo, start: number, end: number, width: number, height: number, fps: number, exactEnd = false): string | null {
  if (!info.streams || info.streams.length !== 2 || !info.packets || !near(Number(info.format?.start_time), 0)) return null;
  const video = info.streams.find((stream) => stream.codec_type === "video");
  const audio = info.streams.find((stream) => stream.codec_type === "audio");
  if (!video || !audio || video.codec_name !== "h264" || video.width !== width || video.height !== height ||
    video.pix_fmt !== "yuv420p" || video.sample_aspect_ratio !== "1:1" || video.has_b_frames !== 0 ||
    video.side_data_list?.length || !near(rate(video.avg_frame_rate), fps) || !near(rate(video.r_frame_rate), fps) ||
    !video.extradata_hash || !video.time_base || !near(Number(video.start_time), 0) ||
    audio.codec_name !== "aac" || audio.sample_rate !== "48000" || audio.channels !== 2 ||
    !audio.extradata_hash || !audio.time_base || !near(Number(audio.start_time), 0) || audio.side_data_list?.length) return null;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) return null;

  const checkPackets = (stream: Stream, videoStream: boolean) => {
    const packets = info.packets!.filter((packet) => packet.stream_index === stream.index);
    if (!packets.length) return false;
    let next = 0;
    let startFound = false;
    let endFound = false;
    for (const packet of packets) {
      const pts = Number(packet.pts_time);
      const dts = Number(packet.dts_time);
      const duration = Number(packet.duration_time);
      if (!videoStream && pts < 0 && packet.flags?.includes("D") && near(pts, dts) && near(pts + duration, 0)) continue;
      if (!near(pts, next) || !near(pts, dts) || !Number.isFinite(duration) || duration <= 0 ||
        (videoStream && !near(duration, 1 / fps))) return false;
      if (near(pts, start)) {
        if (videoStream && !packet.flags?.includes("K")) return false;
        startFound = true;
      }
      if (near(pts, end)) endFound = true;
      next = pts + duration;
    }
    return startFound && (exactEnd ? near(next, end) : endFound || near(next, end));
  };
  if (!checkPackets(video, true) || !checkPackets(audio, false)) return null;
  return JSON.stringify([
    video.codec_name, video.profile, video.level, video.width, video.height, video.pix_fmt, video.sample_aspect_ratio,
    video.avg_frame_rate, video.time_base, video.extradata_hash,
    audio.codec_name, audio.profile, audio.sample_rate, audio.channels, audio.channel_layout, audio.time_base, audio.extradata_hash,
  ]);
}

export async function tryStreamCopy(
  ffmpeg: FFmpeg, clips: Clip[], durations: number[], width: number, height: number, fps: number, signal: AbortSignal,
): Promise<boolean> {
  let signature: string | null = null;
  let totalDuration = 0;
  const list = ["ffconcat version 1.0"];
  const probe = async (input: string, output: string): Promise<FileInfo> => {
    await ffmpeg.ffprobe([
      "-v", "error", "-show_streams", "-show_packets", "-show_format", "-show_data_hash", "sha256",
      "-show_entries", "format=start_time:stream=index,codec_type,codec_name,width,height,pix_fmt,sample_aspect_ratio,avg_frame_rate,r_frame_rate,has_b_frames,time_base,sample_rate,channels,channel_layout,extradata_hash,profile,level,start_time:stream_side_data:packet=stream_index,pts_time,dts_time,duration_time,flags",
      "-of", "json", input, "-o", output,
    ]);
    const raw = await ffmpeg.readFile(output, "utf8");
    if (typeof raw !== "string") throw new Error("Invalid stream-copy probe output.");
    return JSON.parse(raw) as FileInfo;
  };
  for (let i = 0; i < clips.length; i++) {
    if (signal.aborted) throw new DOMException("Export cancelled.", "AbortError");
    const info = await probe(`/inputs/clip${i}`, `copy-probe${i}.json`);
    const clip = clips[i];
    const end = Math.min(clip.end ?? durations[i], durations[i]);
    const candidate = copyCompatible(info, clip.start, end, width, height, fps);
    if (!candidate || (signature && signature !== candidate)) return false;
    signature = candidate;
    const duration = Math.round((end - clip.start) * fps) / fps;
    totalDuration += duration;
    // ffconcat compares rounded timestamps; stop before the first packet at the end boundary.
    list.push(`file '/inputs/clip${i}'`, `inpoint ${clip.start}`, `outpoint ${end - 0.000002}`, `duration ${duration}`);
  }
  await ffmpeg.writeFile("copy-list.txt", new TextEncoder().encode(list.join("\n") + "\n"));
  const exit = await ffmpeg.exec(["-f", "concat", "-safe", "0", "-i", "copy-list.txt", "-map", "0:v:0", "-map", "0:a:0", "-c", "copy", "-movflags", "+faststart", "output.mp4"]);
  if (exit !== 0) throw new Error("FFmpeg stream copy failed.");
  if (!copyCompatible(await probe("output.mp4", "copy-output-probe.json"), 0, totalDuration, width, height, fps, true)) {
    await ffmpeg.deleteFile("output.mp4");
    return false;
  }
  return true;
}
