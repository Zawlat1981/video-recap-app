"use client";

import { useEffect, useRef, useState } from "react";
import { Download, Mic, Pause, Save, Scissors, Sparkles, Upload, Volume2 } from "lucide-react";
import type { FFmpeg } from "@ffmpeg/ffmpeg";
import { fetchFile } from "@ffmpeg/util";

type Ratio = "16:9" | "9:16" | "1:1";
type Resolution = "720p" | "1080p" | "4K";
type FilterName = "none" | "warm" | "cool" | "vivid" | "mono";

type Draft = {
  ratio: Ratio;
  resolution: Resolution;
  fps: 30 | 60;
  speed: number;
  start: number;
  end: number;
  text: string;
  textStart: number;
  textEnd: number;
  textX: number;
  textY: number;
  textSize: number;
  brightness: number;
  contrast: number;
  saturation: number;
  filter: FilterName;
};

const DRAFT_KEY = "recapkit-local-draft-v1";
const DEFAULT_DRAFT: Draft = {
  ratio: "16:9",
  resolution: "1080p",
  fps: 30,
  speed: 1,
  start: 0,
  end: 0,
  text: "",
  textStart: 0,
  textEnd: 0,
  textX: 50,
  textY: 82,
  textSize: 48,
  brightness: 100,
  contrast: 100,
  saturation: 100,
  filter: "none",
};

function openDraftDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("recapkit-offline", 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains("files")) database.createObjectStore("files");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function saveSourceBlob(blob: Blob) {
  const database = await openDraftDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction("files", "readwrite");
    transaction.objectStore("files").put(blob, "source-video");
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
  database.close();
}

async function loadSourceBlob() {
  const database = await openDraftDatabase();
  const blob = await new Promise<Blob | undefined>((resolve, reject) => {
    const transaction = database.transaction("files", "readonly");
    const request = transaction.objectStore("files").get("source-video");
    request.onsuccess = () => resolve(request.result as Blob | undefined);
    request.onerror = () => reject(request.error);
  });
  database.close();
  return blob;
}

function escapeDrawText(text: string) {
  return text.replace(/\\/g, "\\\\").replace(/:/g, "\\:").replace(/'/g, "\\'").replace(/,/g, "\\,");
}

function dimensions(ratio: Ratio, resolution: Resolution) {
  if (resolution === "4K") {
    if (ratio === "9:16") return [2160, 3840];
    if (ratio === "1:1") return [2160, 2160];
    return [3840, 2160];
  }
  if (resolution === "1080p") {
    if (ratio === "9:16") return [1080, 1920];
    if (ratio === "1:1") return [1080, 1080];
    return [1920, 1080];
  }
  if (ratio === "9:16") return [720, 1280];
  if (ratio === "1:1") return [720, 720];
  return [1280, 720];
}

function formatTime(seconds: number) {
  if (!Number.isFinite(seconds)) return "0:00";
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}

export function LocalEditingStudio({
  file,
  previewUrl,
  duration,
}: {
  file: File | null;
  previewUrl: string | null;
  duration: number;
}) {
  const [draft, setDraft] = useState<Draft>(DEFAULT_DRAFT);
  const [localFile, setLocalFile] = useState<File | null>(file);
  const [localUrl, setLocalUrl] = useState<string | null>(previewUrl);
  const [mergeFiles, setMergeFiles] = useState<File[]>([]);
  const [musicFile, setMusicFile] = useState<File | null>(null);
  const [voiceBlob, setVoiceBlob] = useState<Blob | null>(null);
  const [customFont, setCustomFont] = useState<File | null>(null);
  const [recording, setRecording] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState("");
  const [draftSaved, setDraftSaved] = useState(false);
  const ffmpegRef = useRef<FFmpeg | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recorderChunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    const saved = window.localStorage.getItem(DRAFT_KEY);
    if (saved) {
      try {
        const restoredDraft = { ...DEFAULT_DRAFT, ...(JSON.parse(saved) as Partial<Draft>) };
        window.queueMicrotask(() => setDraft(restoredDraft));
      } catch {
        window.localStorage.removeItem(DRAFT_KEY);
      }
    }
    void loadSourceBlob().then((blob) => {
      if (!blob || file) return;
      const restored = new File([blob], "restored-draft-video", { type: blob.type || "video/mp4" });
      setLocalFile(restored);
      setLocalUrl(URL.createObjectURL(restored));
    }).catch(() => undefined);
  }, [file]);

  useEffect(() => {
    if (!file) return;
    window.queueMicrotask(() => {
      setLocalFile(file);
      setLocalUrl(previewUrl);
    });
    void saveSourceBlob(file).catch(() => undefined);
  }, [file, previewUrl]);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setDraft((current) => ({
        ...current,
        end: current.end || Math.max(0, duration),
        textEnd: current.textEnd || Math.max(0, duration),
      }));
    }, 0);
    return () => window.clearTimeout(timeout);
  }, [duration]);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      window.localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
      setDraftSaved(true);
      window.setTimeout(() => setDraftSaved(false), 1400);
    }, 650);
    return () => window.clearTimeout(timeout);
  }, [draft]);

  function updateDraft<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  async function chooseLocalVideo(event: React.ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0];
    event.target.value = "";
    if (!selected) return;
    if (localUrl?.startsWith("blob:")) URL.revokeObjectURL(localUrl);
    const url = URL.createObjectURL(selected);
    setLocalFile(selected);
    setLocalUrl(url);
    await saveSourceBlob(selected).catch(() => undefined);
  }

  async function toggleRecording() {
    if (recording) {
      recorderRef.current?.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((type) =>
        MediaRecorder.isTypeSupported(type),
      );
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recorderChunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size) recorderChunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        setVoiceBlob(new Blob(recorderChunksRef.current, { type: recorder.mimeType || "audio/webm" }));
        stream.getTracks().forEach((track) => track.stop());
        setExportProgress("Voice recording ready.");
      };
      recorder.start();
      recorderRef.current = recorder;
      setRecording(true);
    } catch {
      setExportProgress("Microphone permission မရရှိပါ။");
    }
  }

  async function getFFmpeg(): Promise<FFmpeg> {
    if (ffmpegRef.current) return ffmpegRef.current;
    const { FFmpeg } = await import("@ffmpeg/ffmpeg");
    const ffmpeg = new FFmpeg();
    ffmpeg.on("progress", ({ progress }) => {
      const percent = Math.max(0, Math.min(100, Math.round(progress * 100)));
      setExportProgress(`Local FFmpeg rendering: ${percent}%`);
    });
    ffmpeg.on("log", ({ message }) => {
      if (message.includes("Error") || message.includes("error")) setExportProgress(message.slice(-180));
    });
    await ffmpeg.load({
      classWorkerURL: "/ffmpeg/ffmpeg-worker.js",
      coreURL: "/ffmpeg/ffmpeg-core.js",
      wasmURL: "/ffmpeg/ffmpeg-core.wasm",
    });
    ffmpegRef.current = ffmpeg;
    return ffmpeg;
  }

  async function exportOffline() {
    if (!localFile) {
      setExportProgress("အရင်ဆုံး local video ရွေးပါ။");
      return;
    }
    if (draft.resolution === "4K") {
      const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;
      if (memory < 4) {
        setExportProgress("4K export အတွက် ဖုန်း memory မလုံလောက်နိုင်ပါ။ 720p သို့မဟုတ် 1080p ကိုသုံးပါ။");
        return;
      }
    }

    setExporting(true);
    setExportProgress("Loading local FFmpeg core...");
    try {
      const ffmpeg = await getFFmpeg();
      const sourceName = "source.mp4";
      await ffmpeg.writeFile(sourceName, await fetchFile(localFile));

      const [width, height] = dimensions(draft.ratio, draft.resolution);
      const args: string[] = ["-y", "-threads", "2", "-i", sourceName];
      const mergeNames: string[] = [];
      for (let index = 0; index < mergeFiles.length; index += 1) {
        const clip = mergeFiles[index];
        const extension = clip.name.match(/\.[^.]+$/)?.[0] ?? ".mp4";
        const clipName = `merge-${index}${extension}`;
        await ffmpeg.writeFile(clipName, await fetchFile(clip));
        mergeNames.push(clipName);
        args.push("-i", clipName);
      }
      let inputIndex = 1 + mergeNames.length;

      if (musicFile) {
        await ffmpeg.writeFile("music" + (musicFile.name.match(/\.[^.]+$/)?.[0] ?? ".mp3"), await fetchFile(musicFile));
        args.push("-i", "music" + (musicFile.name.match(/\.[^.]+$/)?.[0] ?? ".mp3"));
      }
      if (voiceBlob) {
        await ffmpeg.writeFile("voice.webm", await fetchFile(voiceBlob));
        args.push("-i", "voice.webm");
      }

      const filters: string[] = [];
      if (mergeNames.length) {
        filters.push(
          `[0:v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},fps=${draft.fps},setpts=PTS-STARTPTS[v0]`,
        );
        mergeNames.forEach((_, index) => {
          filters.push(
            `[${index + 1}:v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},fps=${draft.fps},setpts=PTS-STARTPTS[v${index + 1}]`,
          );
        });
        const mergedLabels = Array.from({ length: mergeNames.length + 1 }, (_, index) => `[v${index}]`).join("");
        filters.push(
          `${mergedLabels}concat=n=${mergeNames.length + 1}:v=1:a=0,setpts=(PTS-STARTPTS)/${draft.speed},eq=brightness=${(draft.brightness - 100) / 100}:contrast=${draft.contrast / 100}:saturation=${draft.saturation / 100}${draft.filter === "mono" ? ",hue=s=0" : draft.filter === "warm" ? ",colortemperature=temperature=6500" : draft.filter === "cool" ? ",colortemperature=temperature=9000" : draft.filter === "vivid" ? ",eq=contrast=1.12:saturation=1.35" : ""}[video]`,
        );
      } else {
        filters.push(
          `[0:v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},fps=${draft.fps},setpts=(PTS-STARTPTS)/${draft.speed},eq=brightness=${(draft.brightness - 100) / 100}:contrast=${draft.contrast / 100}:saturation=${draft.saturation / 100}${draft.filter === "mono" ? ",hue=s=0" : draft.filter === "warm" ? ",colortemperature=temperature=6500" : draft.filter === "cool" ? ",colortemperature=temperature=9000" : draft.filter === "vivid" ? ",eq=contrast=1.12:saturation=1.35" : ""}[video]`,
        );
      }

      if (draft.text.trim()) {
        let fontArg = "";
        if (customFont) {
          await ffmpeg.writeFile("custom-font.ttf", await fetchFile(customFont));
          fontArg = ":fontfile=/custom-font.ttf";
        }
        const text = escapeDrawText(draft.text.replace(/\n/g, "\\n"));
        filters.push(`[video]drawtext=text='${text}'${fontArg}:x=(w-tw)*${draft.textX / 100}:y=(h-th)*${draft.textY / 100}:fontsize=${draft.textSize}:fontcolor=white:borderw=3:bordercolor=black:enable='between(t,${draft.textStart},${draft.textEnd})'[outv]`);
      } else {
        filters.push("[video]null[outv]");
      }

      const audioFilters: string[] = [];
      audioFilters.push("[0:a]atempo=1" + "[outa]");
      if (draft.speed !== 1) {
        let tempo = draft.speed;
        const tempos: number[] = [];
        while (tempo > 2) { tempos.push(2); tempo /= 2; }
        while (tempo < 0.5) { tempos.push(0.5); tempo /= 0.5; }
        tempos.push(tempo);
        audioFilters[0] = `[0:a]` + tempos.map((value) => `atempo=${value}`).join(",") + "[outa]";
      }

      const extraAudioInputs: string[] = [];
      if (musicFile) extraAudioInputs.push(`[${inputIndex++}:a]`);
      if (voiceBlob) extraAudioInputs.push(`[${inputIndex++}:a]`);
      if (extraAudioInputs.length) {
        audioFilters.push(`${extraAudioInputs.join("")}${extraAudioInputs.length === 1 ? "" : ""}amix=inputs=${extraAudioInputs.length + 1}:duration=first:dropout_transition=2[outa-mix]`);
      }

      args.push(
        "-filter_complex",
        filters.join(";") + ";" + audioFilters.join(";"),
        "-map",
        "[outv]",
        "-map",
        extraAudioInputs.length ? "[outa-mix]" : "[outa]",
        "-ss",
        String(draft.start),
        "-t",
        String(Math.max(0.1, draft.end - draft.start)),
      );

      const outputName = `recapkit-${Date.now()}-${draft.resolution}-${draft.ratio.replace(":", "x")}.mp4`;
      args.push(
        "-c:v",
        "libx264",
        "-preset",
        draft.resolution === "4K" ? "ultrafast" : "veryfast",
        "-crf",
        draft.resolution === "4K" ? "28" : "23",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-movflags",
        "+faststart",
        "-threads",
        "2",
        outputName,
      );

      await ffmpeg.exec(args);
      const data = await ffmpeg.readFile(outputName);
      const blob = new Blob([data as BlobPart], { type: "video/mp4" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = outputName;
      anchor.click();
      URL.revokeObjectURL(url);
      await ffmpeg.deleteFile(sourceName).catch(() => undefined);
      await ffmpeg.deleteFile(outputName).catch(() => undefined);
      setExportProgress("Local FFmpeg export ပြီးပါပြီ။");
    } catch (error) {
      setExportProgress(error instanceof Error ? error.message : "Local export မအောင်မြင်ပါ။");
    } finally {
      setExporting(false);
    }
  }

  return (
    <section className="local-studio panel" id="local-studio" aria-labelledby="local-studio-title">
      <div className="local-studio-heading">
        <div><span className="section-kicker">100% OFFLINE / LOCAL FFMPEG.WASM</span><h2 id="local-studio-title">ဖုန်းပေါ်မှာ တည်းဖြတ်ပါ</h2></div>
        <span className={`draft-state${draftSaved ? " saved" : ""}`}><Save size={13} /> {draftSaved ? "Draft saved" : "Auto-save"}</span>
      </div>

      <div className="local-timeline-layout">
        <div className="local-preview">
          {localUrl ? <video src={localUrl} controls playsInline preload="metadata" /> : (
            <label className="local-drop"><Upload size={22} /><strong>Offline video ရွေးပါ</strong><input type="file" accept="video/mp4,video/webm,video/quicktime,.mov,.mkv" onChange={chooseLocalVideo} /></label>
          )}
          {draft.text.trim() && <div className="local-preview-text" style={{ left: `${draft.textX}%`, top: `${draft.textY}%`, fontSize: `${Math.min(34, draft.textSize / 2)}px` }}>{draft.text}</div>}
        </div>

        <div className="local-controls">
          <div className="local-control-grid">
            <label>Trim start<input type="number" min={0} max={duration || 86400} step={0.1} value={draft.start} onChange={(event) => updateDraft("start", Number(event.target.value))} /></label>
            <label>Trim end<input type="number" min={0} max={duration || 86400} step={0.1} value={draft.end} onChange={(event) => updateDraft("end", Number(event.target.value))} /></label>
            <label>Speed<select value={draft.speed} onChange={(event) => updateDraft("speed", Number(event.target.value))}><option value={0.5}>0.5× Slow</option><option value={1}>1× Normal</option><option value={1.5}>1.5× Fast</option><option value={2}>2× Fast</option></select></label>
            <label>Aspect ratio<select value={draft.ratio} onChange={(event) => updateDraft("ratio", event.target.value as Ratio)}><option value="16:9">16:9 YouTube</option><option value="9:16">9:16 Reels</option><option value="1:1">1:1 Square</option></select></label>
            <label>Resolution<select value={draft.resolution} onChange={(event) => updateDraft("resolution", event.target.value as Resolution)}><option value="720p">720p</option><option value="1080p">1080p</option><option value="4K">4K</option></select></label>
            <label>FPS<select value={draft.fps} onChange={(event) => updateDraft("fps", Number(event.target.value) as 30 | 60)}><option value={30}>30 fps</option><option value={60}>60 fps</option></select></label>
          </div>

          <div className="local-track">
            <div className="local-track-heading"><Scissors size={15} /><strong>Video + text timeline</strong><span>{formatTime(draft.start)} → {formatTime(draft.end || duration)}</span></div>
            <div className="local-track-bar"><span style={{ left: `${duration ? draft.start / duration * 100 : 0}%`, width: `${duration ? Math.max(2, (draft.end - draft.start) / duration * 100) : 100}%` }} /></div>
          </div>

          <div className="local-text-tools">
            <label>Myanmar / custom text<textarea value={draft.text} onChange={(event) => updateDraft("text", event.target.value)} placeholder="စာသားရေးပါ..." /></label>
            <div className="local-control-grid">
              <label>Text start<input type="number" min={0} step={0.1} value={draft.textStart} onChange={(event) => updateDraft("textStart", Number(event.target.value))} /></label>
              <label>Text end<input type="number" min={0} step={0.1} value={draft.textEnd} onChange={(event) => updateDraft("textEnd", Number(event.target.value))} /></label>
              <label>X position <strong>{draft.textX}%</strong><input type="range" min={5} max={95} value={draft.textX} onChange={(event) => updateDraft("textX", Number(event.target.value))} /></label>
              <label>Y position <strong>{draft.textY}%</strong><input type="range" min={5} max={95} value={draft.textY} onChange={(event) => updateDraft("textY", Number(event.target.value))} /></label>
              <label>Text size<input type="range" min={18} max={120} value={draft.textSize} onChange={(event) => updateDraft("textSize", Number(event.target.value))} /></label>
              <label>Filter<select value={draft.filter} onChange={(event) => updateDraft("filter", event.target.value as FilterName)}><option value="none">Original</option><option value="warm">Warm</option><option value="cool">Cool</option><option value="vivid">Vivid</option><option value="mono">Mono</option></select></label>
            </div>
          </div>

          <div className="local-adjustments">
            <label>Brightness <strong>{draft.brightness}%</strong><input type="range" min={50} max={150} value={draft.brightness} onChange={(event) => updateDraft("brightness", Number(event.target.value))} /></label>
            <label>Contrast <strong>{draft.contrast}%</strong><input type="range" min={50} max={150} value={draft.contrast} onChange={(event) => updateDraft("contrast", Number(event.target.value))} /></label>
            <label>Saturation <strong>{draft.saturation}%</strong><input type="range" min={0} max={200} value={draft.saturation} onChange={(event) => updateDraft("saturation", Number(event.target.value))} /></label>
          </div>

          <div className="local-assets">
            <label className="local-upload"><Upload size={15} /> Import .ttf / .otf font<input type="file" accept=".ttf,.otf,font/ttf,font/otf" onChange={(event) => setCustomFont(event.target.files?.[0] ?? null)} /></label>
            <label className="local-upload"><Volume2 size={15} /> Import music<input type="file" accept="audio/*" onChange={(event) => setMusicFile(event.target.files?.[0] ?? null)} /></label>
            <label className="local-upload"><Upload size={15} /> Merge clips<input type="file" accept="video/*,.mkv" multiple onChange={(event) => setMergeFiles(Array.from(event.target.files ?? []))} /></label>
            <button type="button" className={`local-upload${recording ? " recording" : ""}`} onClick={() => void toggleRecording()}>{recording ? <Pause size={15} /> : <Mic size={15} />} {recording ? "Stop voice recording" : "Record voiceover"}</button>
          </div>

          {customFont && <small className="local-help">Custom font: {customFont.name}</small>}
          {voiceBlob && <small className="local-help">Voice recording ready.</small>}
          {musicFile && <small className="local-help">Music ready: {musicFile.name}</small>}
          {mergeFiles.length > 0 && <small className="local-help">{mergeFiles.length + 1} clips selected for merge/export.</small>}

          <button type="button" className="button button-primary local-export-button" onClick={() => void exportOffline()} disabled={!localFile || exporting}>
            {exporting ? <Sparkles className="spin" size={15} /> : <Download size={15} />} {exporting ? "Local FFmpeg export..." : "Export offline MP4"}
          </button>
          {exportProgress && <p className="local-export-status" role="status">{exportProgress}</p>}
        </div>
      </div>
    </section>
  );
}
