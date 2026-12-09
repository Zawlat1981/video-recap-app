"use client";

import { useEffect, useRef, useState } from "react";
import { FFmpeg } from "@ffmpeg/ffmpeg";
import { Capacitor } from "@capacitor/core";
import type { FFFSType } from "@ffmpeg/ffmpeg";
import { fetchFile } from "@ffmpeg/util";
import { Clapperboard, Download, Film, GripVertical, Mic, Music, Plus, RefreshCw, Scissors, Settings2, Sparkles, Type, Upload, X, ChevronDown, ChevronUp } from "lucide-react";
import { AIScript } from "./AIScript";
import { clearDraft, clearExport, createProjectClip, loadDraft, loadExport, mediaFor, moveProjectClip, replaceProjectClip, saveDraft, saveExport, validPhotoDuration } from "./editorDraft";
import type { Caption, Clip, EditorProject, Filter, Ratio, Resolution } from "./editorDraft";
import { exportProgress as calculateExportProgress } from "./exportProgress";
import { renderHardwareVideo } from "./hardwareExport";
import { tryStreamCopy } from "./safeStreamCopy";
import { PhotoPreview } from "./PhotoPreview";
import { photoAsPng, photoDataUrl, photoVideoFilter, preparePhoto, readDataUrl } from "./photoClip";
import { nativeExportBridge, saveNativeVideo, shareNativeVideo } from "./nativeExport";
import { extraAudioFilters } from "./audioMix";
import { previewTimelineTime } from "./previewTimeline";
import { usePreviewAudio } from "./usePreviewAudio";
import { CaptionReviewCard } from "./CaptionReviewCard";
import { activeCaptionIndex, captionVisibility } from "./captionTiming";
import { applyCaptionStyle } from "./captionStyle";
import { WatermarkControls } from "./WatermarkControls";
import { parseWatermark, WATERMARK_DEFAULTS, WATERMARK_KEY, watermarkCanvas, watermarkPosition } from "./watermark";
import type { Watermark } from "./watermark";
import { transcribeAudio } from "../services/autoCaptions";
import { GEMINI_KEY } from "../services/geminiEngine";
import { splitCaptionText } from "./splitCaption";
import type { PhotoSettings } from "./editorDraft";

type Tool = "cut" | "merge" | "text" | "audio" | "export" | "ai";
type Probe = { format?: { duration?: string }; streams?: { codec_type?: string }[] };

function newCaption(): Caption {
  return {
    id: crypto.randomUUID(), text: "", start: 0, end: 3, size: 48, fontWeight: 400, color: "#ffffff", x: 50, y: 80,
    width: 90, outline: true, outlineColor: "#000000", outlineWidth: 2, shadow: true,
    background: false, backgroundColor: "#000000", backgroundOpacity: 70, preset: "white-outline",
  };
}

function outlineWidthForFont(size: number, outlineWidth: number, renderedSize: number): number {
  return Math.min(outlineWidth, size * 0.1) * renderedSize / size;
}

function wrapCaptionText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const rawLine of text.split("\n")) {
    let line = "";
    const graphemes = typeof Intl.Segmenter === "undefined"
      ? Array.from(rawLine)
      : Array.from(new Intl.Segmenter("my", { granularity: "grapheme" }).segment(rawLine), ({ segment }) => segment);
    for (const segment of graphemes) {
      const next = line + segment;
      if (line && ctx.measureText(next).width > maxWidth) {
        lines.push(line.trimEnd());
        line = segment.trimStart();
      } else {
        line = next;
      }
    }
    lines.push(line);
  }
  return lines.length ? lines : [""];
}

const tools = [
  { id: "cut", name: "Cut & Trim", icon: Scissors },
  { id: "merge", name: "Merge Clips", icon: Film },
  { id: "text", name: "Text & Fonts", icon: Type },
  { id: "audio", name: "Audio & Voice", icon: Music },
  { id: "export", name: "Adjust & Export", icon: Settings2 },
  { id: "ai", name: "AI Script", icon: Sparkles },
] as const;

function dimensions(ratio: Ratio, resolution: Resolution): [number, number] {
  const short = resolution === "4K" ? 2160 : resolution === "1080p" ? 1080 : 720;
  if (ratio === "1:1") return [short, short];
  if (ratio === "4:5") return [short, Math.round(short * 5 / 4 / 2) * 2];
  const long = Math.round(short * 16 / 9 / 2) * 2;
  return ratio === "9:16" ? [short, long] : [long, short];
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function checkExec(ffmpeg: FFmpeg, args: string[]) {
  const exit = await ffmpeg.exec(args);
  if (exit !== 0) throw new Error(`FFmpeg failed (code ${exit}).`);
}

async function loadEngine(ffmpeg: FFmpeg) {
  await ffmpeg.load({
    classWorkerURL: new URL("/ffmpeg/ffmpeg-worker.js", location.origin).href,
    coreURL: new URL("/ffmpeg/ffmpeg-core-esm.js", location.origin).href,
    wasmURL: new URL("/ffmpeg/ffmpeg-core.wasm", location.origin).href,
  });
}

async function validatePreviewFile(file: File): Promise<void> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error("ဖြတ်ပြီးသား video ကို ဖွင့်ရန် အချိန်ကြာလွန်းနေပါသည်။")), 30_000);
      video.onloadedmetadata = () => {
        window.clearTimeout(timer);
        if (Number.isFinite(video.duration) && video.duration > 0) resolve();
        else reject(new Error("ဖြတ်ပြီးသား video ၏ ကြာချိန်ကို ဖတ်မရပါ။"));
      };
      video.onerror = () => { window.clearTimeout(timer); reject(new Error("ဖြတ်ပြီးသား video ကို ဤ browser တွင် ဖွင့်မရပါ။")); };
      video.preload = "metadata";
      video.src = url;
    });
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

async function probe(ffmpeg: FFmpeg, name: string, index: number): Promise<{ duration: number; audio: boolean }> {
  const output = `probe${index}.json`;
  await ffmpeg.ffprobe(["-v", "error", "-show_entries", "format=duration:stream=codec_type", "-of", "json", name, "-o", output]);
  const info = JSON.parse(await ffmpeg.readFile(output, "utf8") as string) as Probe;
  const duration = Number(info.format?.duration);
  if (!Number.isFinite(duration) || duration <= 0 || !info.streams?.some((stream) => stream.codec_type === "video")) {
    throw new Error("The selected file has no readable video or duration.");
  }
  return { duration, audio: info.streams.some((stream) => stream.codec_type === "audio") };
}

export function LocalEditingStudio() {
  const [tool, setTool] = useState<Tool>("cut");
  const [aiIdea, setAiIdea] = useState("");
  const [verifiedGeminiKey, setVerifiedGeminiKey] = useState("");
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === GEMINI_KEY || event.key === null) setVerifiedGeminiKey("");
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  const [clips, setClips] = useState<Clip[]>([]);
  const [selected, setSelected] = useState(0);
  const [clipHistory, setClipHistory] = useState<{ clips: Clip[]; selected: number }[]>([]);
  const [duration, setDuration] = useState(0);
  const [trimStartText, setTrimStartText] = useState("0");
  const [trimEndText, setTrimEndText] = useState("");
  const [speed, setSpeed] = useState(1);
  const [captions, setCaptions] = useState<Caption[]>([]);
  const [captionIndex, setCaptionIndex] = useState(0);
  const [font, setFont] = useState<File | null>(null);
  const [fontFamily, setFontFamily] = useState("Noto Sans Myanmar");
  const [logo, setLogo] = useState<Watermark | null>(null);
  const [logoLoading, setLogoLoading] = useState(true);
  const [music, setMusic] = useState<File | null>(null);
  const [voice, setVoice] = useState<Blob | null>(null);
  const [musicVolume, setMusicVolume] = useState(0.17);
  const [voiceVolume, setVoiceVolume] = useState(1);
  const [savingVideo, setSavingVideo] = useState(false);
  const [nativeSaved, setNativeSaved] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordingPending, setRecordingPending] = useState(false);
  const [ratio, setRatio] = useState<Ratio>("16:9");
  const [resolution, setResolution] = useState<Resolution>("720p");
  const [fps, setFps] = useState<30 | 60>(30);
  const [brightness, setBrightness] = useState(100);
  const [contrast, setContrast] = useState(100);
  const [saturation, setSaturation] = useState(100);
  const [filter, setFilter] = useState<Filter>("none");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [preview, setPreview] = useState<{ id: string; url: string } | null>(null);
  const [time, setTime] = useState(0);
  const [previewHeight, setPreviewHeight] = useState(0);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [captionBusy, setCaptionBusy] = useState(false);
  const [splitBusy, setSplitBusy] = useState(false);
  const [captionDrafts, setCaptionDrafts] = useState<Record<string, string>>({});
  const [photoSeek, setPhotoSeek] = useState<{ clipId: string; time: number; id: number } | null>(null);
  const [previewDurations, setPreviewDurations] = useState<Map<string, number>>(() => new Map());
  const [draftState, setDraftState] = useState<"loading" | "ready" | "error" | "clearing">("loading");
  const [saveStatus, setSaveStatus] = useState("");
  const [exportProgress, setExportProgress] = useState<number | null>(null);
  const [exportMode, setExportMode] = useState("");
  const [exportWarning, setExportWarning] = useState("");
  const [savedExport, setSavedExport] = useState<Blob | null>(null);
  const [exportStored, setExportStored] = useState(true);
  const exportJob = useRef<{ ffmpeg: FFmpeg; controller: AbortController } | null>(null);
  const wakeLock = useRef<WakeLockSentinel | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const draftWrite = useRef<Promise<void>>(Promise.resolve());
  const savedMedia = useRef(new Map<string, Blob>());
  const draftGeneration = useRef(0);
  const skipSave = useRef(false);
  const importedFace = useRef<FontFace | null>(null);
  const fontRequest = useRef(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const previewFrame = useRef<HTMLDivElement | null>(null);
  const pendingJump = useRef<{ clipId: string; time: number } | null>(null);
  const previewingTrimStart = useRef(false);
  const autoPlayNext = useRef(false);
  const clipList = useRef<HTMLOListElement | null>(null);
  const drag = useRef<{ id: string; target: string; pointerId: number; x: number; y: number; frame: number } | null>(null);
  const [dragTarget, setDragTarget] = useState<string | null>(null);
  const currentClip = clips[selected];
  const start = currentClip?.start ?? 0;
  const end = currentClip?.end ?? duration;
  const caption = captions[captionIndex];
  const rangeFrom = Number(trimStartText);
  const rangeTo = Number(trimEndText);
  const validRange = !!currentClip && duration > 0 && !!trimStartText.trim() && !!trimEndText.trim() &&
    Number.isFinite(rangeFrom) && Number.isFinite(rangeTo) &&
    rangeFrom >= (currentClip.rangeStart ?? 0) && rangeTo <= Math.min(currentClip.rangeEnd ?? duration, duration) &&
    rangeFrom < rangeTo;
  const timelineTime = previewTimelineTime(clips, selected, time, speed, previewDurations);
  const activeCaption = activeCaptionIndex(captions, timelineTime);
  usePreviewAudio(music, voice, musicVolume, voiceVolume, previewPlaying && !busy, timelineTime, setMessage);

  useEffect(() => {
    const element = previewFrame.current;
    if (!element) return;
    const measure = () => setPreviewHeight(element.getBoundingClientRect().height);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element);
    window.addEventListener("resize", measure);
    measure();
    return () => { observer?.disconnect(); window.removeEventListener("resize", measure); };
  }, [draftState]);

  useEffect(() => {
    if (!previewPlaying || currentClip?.photo) return;
    let frame = 0;
    const tick = () => {
      const video = videoRef.current;
      if (video && !video.paused) setTime(video.currentTime);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [previewPlaying, currentClip?.id, currentClip?.photo]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      const saved = localStorage.getItem(WATERMARK_KEY);
      if (saved && active) setLogo(parseWatermark(saved));
    }).catch((error) => {
      if (active) setMessage(`သိမ်းထားသော logo ကို ဖတ်မရပါ။ ${error instanceof Error ? error.message : String(error)}`);
    }).finally(() => { if (active) setLogoLoading(false); });
    return () => { active = false; };
  }, []);

  function saveLogo(next: Watermark | null) {
    try {
      if (next) localStorage.setItem(WATERMARK_KEY, JSON.stringify(next));
      else localStorage.removeItem(WATERMARK_KEY);
      setLogo(next);
      setMessage("");
    } catch (error) {
      setMessage(`Logo သိမ်းမရပါ။ Storage space စစ်ပါ။ ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async function selectLogo(file: File) {
    setLogoLoading(true);
    try {
      const dataUrl = await photoDataUrl(file);
      if (!/^data:image\/(?:png|jpe?g);base64,/i.test(dataUrl)) throw new Error("Choose a PNG or JPG image.");
      saveLogo({ ...(logo ?? WATERMARK_DEFAULTS), dataUrl });
    } catch (error) {
      setMessage(`Logo ဖွင့်မရပါ။ ${error instanceof Error ? error.message : String(error)}`);
    } finally { setLogoLoading(false); }
  }

  useEffect(() => {
    const pending: { video: HTMLVideoElement; url: string }[] = [];
    for (const clip of clips) {
      if (clip.photo || clip.end !== null) continue;
      const video = document.createElement("video");
      const url = URL.createObjectURL(clip.file);
      pending.push({ video, url });
      video.preload = "metadata";
      video.onloadedmetadata = () => {
        const length = video.duration;
        if (Number.isFinite(length) && length > 0) setPreviewDurations((existing) => {
          if (existing.get(clip.id) === length) return existing;
          const next = new Map(existing); next.set(clip.id, length); return next;
        });
      };
      video.src = url;
    }
    return () => pending.forEach(({ video, url }) => { video.onloadedmetadata = null; video.removeAttribute("src"); video.load(); URL.revokeObjectURL(url); });
  }, [clips]);

  function updateCaption(update: Partial<Caption>) {
    setCaptions((existing) => existing.map((item, index) => index === captionIndex ? { ...item, ...update } : item));
  }

  function rememberClips() {
    setClipHistory((history) => [...history, { clips, selected }]);
  }

  function undoClipEdit() {
    const previous = clipHistory[clipHistory.length - 1];
    if (!previous) return;
    setClips(previous.clips);
    setSelected(previous.selected);
    setClipHistory((history) => history.slice(0, -1));
    setMessage("နောက်ဆုံး clip ပြင်ဆင်မှုကို ပြန်နောက်ဆုတ်ပြီးပါပြီ။");
  }

  useEffect(() => {
    let active = true;
    loadDraft().then(async (project) => {
      if (!active) return;
      if (project instanceof File) {
        const id = crypto.randomUUID();
        setClips([{ id, sourceId: id, file: project, start: 0, end: null, rangeStart: 0, rangeEnd: null }]);
      } else if (project) {
        const restoredClips = await Promise.all(project.clips.map(async (clip) => {
          if (!clip.photo) return clip;
          try { return { ...clip, imageDataUrl: await photoDataUrl(clip.file) }; }
          catch (error) {
            setMessage(`သိမ်းထားသော ဓာတ်ပုံကို ဖွင့်မရပါ: ${clip.file.name}. ${error instanceof Error ? error.message : String(error)}`);
            return clip;
          }
        }));
        if (!active) return;
        savedMedia.current = mediaFor(project);
        setClips(restoredClips); setSelected(project.selected); setSpeed(project.speed);
        setCaptions(project.captions); setCaptionIndex(project.captionIndex);
        setFont(project.font); setMusic(project.music); setVoice(project.voice);
        setMusicVolume(project.musicVolume); setVoiceVolume(project.voiceVolume);
        setRatio(project.ratio); setResolution(project.resolution); setFps(project.fps);
        setBrightness(project.brightness); setContrast(project.contrast); setSaturation(project.saturation); setFilter(project.filter);
        if (project.font) {
          try {
            const face = new FontFace("RecapKitImported", await project.font.arrayBuffer());
            await face.load();
            if (active) { document.fonts.add(face); importedFace.current = face; setFontFamily("RecapKitImported"); }
          } catch { if (active) setMessage("သိမ်းထားသော font ကို ပြန်ဖွင့်မရပါ။ Font ကို ပြန်ထည့်ပါ။"); }
        }
      }
      if (active) setDraftState("ready");
    }).catch((error) => {
      if (active) { setDraftState("error"); setSaveStatus(`Draft ပြန်ဖွင့်မရပါ။ Auto-save ပိတ်ထားသည်။ ${error instanceof Error ? error.message : ""}`); }
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (draftState !== "ready") return;
    if (skipSave.current) { skipSave.current = false; return; }
    const project: EditorProject = { clips, selected, speed, captions, captionIndex, font, music, voice, musicVolume, voiceVolume, ratio, resolution, fps, brightness, contrast, saturation, filter };
    const generation = ++draftGeneration.current;
    const pending = window.setTimeout(() => setSaveStatus("Draft သိမ်းရန် စောင့်နေပါတယ်…"), 0);
    const timer = window.setTimeout(() => {
      setSaveStatus("Draft သိမ်းနေပါတယ်…");
      const save = async () => {
        if (generation !== draftGeneration.current) return;
        savedMedia.current = await saveDraft(project, savedMedia.current);
        if (generation === draftGeneration.current) setSaveStatus("Draft သိမ်းပြီးပါပြီ။");
      };
      draftWrite.current = draftWrite.current.then(save, save);
      void draftWrite.current.catch((error) => {
        if (generation === draftGeneration.current) setSaveStatus(`Draft မသိမ်းနိုင်ပါ။ Storage space စစ်ပါ။ ${error instanceof Error ? error.message : ""}`);
      });
    }, 500);
    return () => { window.clearTimeout(pending); window.clearTimeout(timer); };
  }, [draftState, clips, selected, speed, captions, captionIndex, font, music, voice, musicVolume, voiceVolume, ratio, resolution, fps, brightness, contrast, saturation, filter]);

  useEffect(() => {
    if (!currentClip?.file) return;
    let active = true;
    const url = currentClip.photo?.duration !== undefined ? null : URL.createObjectURL(currentClip.file);
    const ready = url ? Promise.resolve(url) : currentClip.imageDataUrl ? Promise.resolve(currentClip.imageDataUrl) : photoDataUrl(currentClip.file);
    void ready.then((source) => {
      if (!active) return;
      previewingTrimStart.current = false;
      setPreview({ id: currentClip.id, url: source }); setDuration(currentClip.photo?.duration ?? 0); setTime(currentClip.start);
      setTrimStartText(String(currentClip.start));
      setTrimEndText(currentClip.end === null ? "" : String(currentClip.end));
    }).catch((error) => { if (active) setMessage(`ဓာတ်ပုံကို ဖွင့်မရပါ။ ${error instanceof Error ? error.message : String(error)}`); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [currentClip?.id, currentClip?.file, currentClip?.start, currentClip?.end, currentClip?.photo?.duration, currentClip?.imageDataUrl]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = speed;
  }, [speed, currentClip?.id]);

  useEffect(() => () => {
    if (recorder.current?.state === "recording") recorder.current.stop();
    exportJob.current?.controller.abort();
    exportJob.current?.ffmpeg.terminate();
    void wakeLock.current?.release();
    if (drag.current) cancelAnimationFrame(drag.current.frame);
  }, []);

  useEffect(() => {
    let active = true;
    const restore = () => {
      void loadExport().then((blob) => { if (active) { setSavedExport(blob); setExportStored(true); } }).catch((error) => {
        if (active) setExportWarning(`သိမ်းထားသော export ကို ပြန်ဖွင့်မရပါ။ ${error instanceof Error ? error.message : ""}`);
      });
    };
    const showExport = () => { setTool("export"); restore(); };
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === "recapkit-export-ready") showExport();
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible" && exportJob.current) void acquireWakeLock(exportJob.current.controller);
    };
    restore();
    if (new URLSearchParams(window.location.search).get("export") === "ready") showExport();
    navigator.serviceWorker?.addEventListener("message", onMessage);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      active = false;
      navigator.serviceWorker?.removeEventListener("message", onMessage);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  async function acquireWakeLock(controller: AbortController) {
    if (!("wakeLock" in navigator)) {
      setExportWarning("Screen Wake Lock ကို ဤ browser တွင် မရနိုင်ပါ။");
      return;
    }
    try {
      const lock = await navigator.wakeLock.request("screen");
      if (controller.signal.aborted || exportJob.current?.controller !== controller) {
        await lock.release();
        return;
      }
      wakeLock.current = lock;
    } catch (error) {
      if (!controller.signal.aborted && document.visibilityState === "visible") {
        setExportWarning(`Screen Wake Lock မရပါ။ ${error instanceof Error ? error.message : ""}`);
      }
    }
  }

  function cancelExport() {
    const job = exportJob.current;
    if (!job) return;
    job.controller.abort();
    job.ffmpeg.terminate();
    setMessage("Export ကို ရပ်လိုက်ပါပြီ။");
  }

  async function notifyExport(permission: Promise<NotificationPermission>) {
    try {
      if (await permission !== "granted") {
        setExportWarning("Notification permission မရပါ။ App ထဲမှ Download လုပ်နိုင်ပါသည်။");
        return;
      }
      const registration = await navigator.serviceWorker?.getRegistration();
      if (!registration) throw new Error("Service worker is not available.");
      await registration.showNotification("ClipNest", {
        body: "ClipNest: ဗီဒီယို Export ထုတ်ပြီးပါပြီ! ဖိုင်သိမ်းရန် နှိပ်ပါ",
        icon: "/icon.svg",
        tag: "recapkit-export-ready",
      });
    } catch (error) {
      setExportWarning(`Notification မပြနိုင်ပါ။ ${error instanceof Error ? error.message : ""}`);
    }
  }

  async function addClips(files: FileList | null) {
    if (!files?.length) return;
    const selectedFiles = Array.from(files);
    setBusy(true);
    try {
      const next = await Promise.all(selectedFiles.map(async (file) => {
        const clip = createProjectClip(file, crypto.randomUUID());
        if (!clip.photo) return clip;
        const photo = await preparePhoto(file);
        return { ...clip, file: photo, imageDataUrl: await photoDataUrl(photo) };
      }));
      rememberClips();
      setClips((existing) => [...existing, ...next]);
      setMessage("");
    } catch (error) { setMessage(`ဓာတ်ပုံထည့်မရပါ။ ${error instanceof Error ? error.message : String(error)}`); }
    finally { setBusy(false); }
  }

  async function replaceClip(file: File | undefined, id: string | undefined) {
    if (!file) return;
    setBusy(true);
    let prepared = file;
    let imageDataUrl: string | undefined;
    try {
      if (createProjectClip(file, "").photo) {
        prepared = await preparePhoto(file);
        imageDataUrl = await photoDataUrl(prepared);
      }
    } catch (error) {
      setMessage(`ဓာတ်ပုံထည့်မရပါ။ ${error instanceof Error ? error.message : String(error)}`);
      setBusy(false);
      return;
    }
    const next = replaceProjectClip({ clips, selected }, id, prepared, crypto.randomUUID());
    setBusy(false);
    if (!next) {
      setMessage("Clip ကို ရှာမတွေ့ပါ။ ထပ်ကြိုးစားပါ။");
      return;
    }
    rememberClips();
    setClips(imageDataUrl ? next.clips.map((clip) => clip.file === prepared ? { ...clip, imageDataUrl } : clip) : next.clips);
    setSelected(next.selected);
    setMessage("");
  }

  function moveClip(index: number, target: number) {
    const next = moveProjectClip({ clips, selected }, index, target);
    if (!next) return;
    rememberClips();
    setClips(next.clips);
    setSelected(next.selected);
    setMessage(`Clip ${index + 1} ကို နေရာ ${target + 1} သို့ ရွှေ့ပြီးပါပြီ။`);
  }

  function updateDragTarget(x: number, y: number) {
    const active = drag.current;
    if (!active) return;
    active.x = x;
    active.y = y;
    const element = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-clip-id]");
    if (element && clipList.current?.contains(element) && element.dataset.clipId) {
      active.target = element.dataset.clipId;
      setDragTarget(active.target);
    }
  }

  function startClipDrag(event: React.PointerEvent<HTMLButtonElement>, id: string) {
    if (event.button !== 0 || drag.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id, target: id, pointerId: event.pointerId, x: event.clientX, y: event.clientY, frame: 0 };
    setDragTarget(id);
    const scroll = () => {
      const active = drag.current;
      if (!active) return;
      const margin = 80;
      const delta = active.y < margin ? -12 : active.y > window.innerHeight - margin ? 12 : 0;
      if (delta) {
        window.scrollBy(0, delta);
        updateDragTarget(active.x, active.y);
      }
      active.frame = requestAnimationFrame(scroll);
    };
    drag.current.frame = requestAnimationFrame(scroll);
  }

  function finishClipDrag(event: React.PointerEvent<HTMLButtonElement>, cancelled: boolean) {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    cancelAnimationFrame(active.frame);
    drag.current = null;
    setDragTarget(null);
    if (!cancelled) moveClip(clips.findIndex((clip) => clip.id === active.id), clips.findIndex((clip) => clip.id === active.target));
  }

  function removeClip(index: number) {
    rememberClips();
    setClips((items) => items.filter((_, clipIndex) => clipIndex !== index));
    setSelected((current) => Math.max(0, current > index ? current - 1 : current === index ? Math.min(index, clips.length - 2) : current));
  }

  function updatePhoto(index: number, update: Partial<PhotoSettings>) {
    const clip = clips[index];
    if (!clip?.photo) return;
    const photo = { ...clip.photo, ...update };
    if (Object.keys(update).every((key) => photo[key as keyof PhotoSettings] === clip.photo![key as keyof PhotoSettings])) return;
    rememberClips();
    setClips((items) => items.map((item, i) => i === index ? { ...item, photo, end: photo.duration, rangeEnd: photo.duration } : item));
  }

  function jumpToCaption(target: number, successMessage = "") {
    let remaining = target * speed;
    for (let i = 0; i < clips.length; i++) {
      const clip = clips[i];
      const clipEnd = clip.end ?? previewDurations.get(clip.id);
      if (clipEnd === undefined || !Number.isFinite(clipEnd)) { setMessage(`${successMessage} Video ကြာချိန်ကို ဖတ်ရန် စောင့်ပြီး ထပ်ကြိုးစားပါ။`.trim()); return; }
      const length = clipEnd - clip.start;
      if (remaining < length || (i === clips.length - 1 && remaining <= length)) {
        const position = clip.start + remaining;
        autoPlayNext.current = false;
        pendingJump.current = null;
        videoRef.current?.pause();
        setPreviewPlaying(false);
        setSelected(i);
        setTime(position);
        if (clip.photo) setPhotoSeek({ clipId: clip.id, time: position, id: Date.now() });
        else if (i === selected && videoRef.current) videoRef.current.currentTime = position;
        else pendingJump.current = { clipId: clip.id, time: position };
        setMessage(successMessage);
        return;
      }
      remaining -= length;
    }
    setMessage(`${successMessage} Subtitle start is outside the video timeline.`.trim());
  }

  async function autoCaptions() {
    if (!voice) { setMessage("Audio & Voice တွင် voiceover အသံဖိုင်ထည့်ပါ။"); return; }
    let key: string;
    try { key = localStorage.getItem(GEMINI_KEY) || process.env.VITE_GEMINI_API_KEY || ""; }
    catch { setMessage("Gemini key ကို ဖတ်မရပါ။ AI settings ကို စစ်ပါ။"); return; }
    if (!key) { setMessage("AI settings တွင် Gemini API key ထည့်ပါ။"); return; }
    if (!window.confirm("Voiceover audio ကို Google Gemini သို့ ပို့၍ စာတန်းထိုးမည်။ ဆက်လုပ်မလား?")) return;
    setCaptionBusy(true);
    try {
      const generated = await transcribeAudio(key, voice);
      setCaptions((existing) => [...existing, ...generated.map<Caption>((item) => ({ ...newCaption(), ...item, y: 85, width: 85, size: 22, fontWeight: 700 }))]);
      const first = generated.reduce((earliest, item) => item.start < earliest.start ? item : earliest);
      const target = first.start <= 0.5 && 0.5 < first.end ? 0.5 : first.start;
      const overlap = activeCaptionIndex(captions, target) >= 0 ? " Overlapping subtitles show the one with the latest start time." : "";
      jumpToCaption(target, `${generated.length} subtitles added. Review timestamps and text before export.${overlap}`);
    } catch (error) { setMessage(`Auto-captions မရပါ။ ${error instanceof Error ? error.message : String(error)}`); }
    finally { setCaptionBusy(false); }
  }

  async function splitLongText() {
    if (!caption) { setMessage("Add a subtitle and enter text first."); return; }
    setSplitBusy(true);
    try {
      let total = 0;
      if (clips.length) {
        for (const clip of clips) {
          const end = clip.end ?? previewDurations.get(clip.id);
          if (end === undefined || !Number.isFinite(end) || end <= clip.start) throw new Error("Wait for video duration to load.");
          total += end - clip.start;
        }
        total /= speed;
      } else if (voice) {
        const url = await readDataUrl(voice);
        total = await new Promise<number>((resolve, reject) => {
          const audio = new Audio();
          const timer = window.setTimeout(() => { audio.removeAttribute("src"); audio.load(); reject(new Error("Audio duration timed out.")); }, 15000);
          audio.onloadedmetadata = () => { window.clearTimeout(timer); const length = audio.duration; audio.removeAttribute("src"); audio.load(); resolve(length); };
          audio.onerror = () => { window.clearTimeout(timer); reject(new Error("Cannot read audio duration.")); };
          audio.src = url;
        });
      }
      const parts = splitCaptionText(captionDrafts[caption.id] ?? caption.text, total);
      const replacements = parts.map((part) => ({ ...caption, ...part, id: crypto.randomUUID() }));
      setCaptions((items) => items.flatMap((item) => item.id === caption.id ? replacements : [item]));
      setCaptionDrafts((existing) => { const next = { ...existing }; delete next[caption.id]; return next; });
      setMessage(`${parts.length} subtitles created across ${total.toFixed(1)} seconds. Review timing before export.`);
    } catch (error) { setMessage(`Split မလုပ်နိုင်ပါ။ ${error instanceof Error ? error.message : String(error)}`); }
    finally { setSplitBusy(false); }
  }

  function advancePreview() {
    if (autoPlayNext.current || selected >= clips.length - 1) return;
    autoPlayNext.current = true;
    setSelected(selected + 1);
  }

  function applyTrim() {
    if (!currentClip || currentClip.photo || !Number.isFinite(duration) || duration <= 0) {
      setMessage("Video ကြာချိန်ကို မဖတ်ရသေးပါ။ ခဏစောင့်ပြီး ထပ်ကြိုးစားပါ။");
      return;
    }
    const from = Number(trimStartText);
    const to = Number(trimEndText);
    const clipStart = currentClip.rangeStart ?? 0;
    const clipEnd = Math.min(currentClip.rangeEnd ?? duration, duration);
    if (!trimStartText.trim() || !trimEndText.trim() || !Number.isFinite(from) || !Number.isFinite(to) ||
      from < clipStart || to > clipEnd || from >= to || to - from < 0.05) {
      setMessage(`Trim အချိန်ကို ${clipStart.toFixed(2)}–${clipEnd.toFixed(2)} စက္ကန့်အတွင်း အနည်းဆုံး 0.05 စက္ကန့် ရွေးပါ။`);
      return;
    }
    if (from !== currentClip.start || to !== (currentClip.end ?? duration)) {
      rememberClips();
      setClips((items) => items.map((item, index) => index === selected ? { ...item, start: from, end: to } : item));
    }
    if (videoRef.current) {
      videoRef.current.currentTime = from;
      setTime(from);
    }
    setMessage("Trim ဖြတ်တောက်ပြီးပါပြီ။ Preview နှင့် export တွင် အသုံးပြုထားပါပြီ။");
  }

  function previewTrimStart(value: string) {
    setTrimStartText(value);
    const position = Number(value);
    const video = videoRef.current;
    if (!currentClip || !video || !value.trim() || !Number.isFinite(position) || !duration ||
      position < (currentClip.rangeStart ?? 0) || position > Math.min(currentClip.rangeEnd ?? duration, duration)) return;
    video.pause();
    previewingTrimStart.current = true;
    video.currentTime = position;
    setTime(position);
  }

  async function cutOutRange() {
    if (busy) return;
    if (!currentClip || currentClip.photo || !Number.isFinite(duration) || duration <= 0) {
      setMessage("Video ကြာချိန်ကို မဖတ်ရသေးပါ။ ခဏစောင့်ပြီး ထပ်ကြိုးစားပါ။");
      return;
    }
    const clipEnd = Math.min(currentClip.end ?? duration, duration);
    if (!validRange || rangeFrom < currentClip.start || rangeTo > clipEnd || rangeTo - rangeFrom < 0.05) {
      setMessage(`Cut Out အချိန်ကို လက်ရှိ clip ၏ ${currentClip.start.toFixed(2)}–${clipEnd.toFixed(2)} စက္ကန့်အတွင်း အနည်းဆုံး 0.05 စက္ကန့် ရွေးပါ။`);
      return;
    }
    const leftLength = rangeFrom - currentClip.start;
    const rightLength = clipEnd - rangeTo;
    if ((leftLength > 0 && leftLength < 0.05) || (rightLength > 0 && rightLength < 0.05)) {
      setMessage("ကျန်မည့် အပိုင်းတစ်ခုစီကို အနည်းဆုံး 0.05 စက္ကန့် ထားပါ။");
      return;
    }
    if (leftLength === 0 && rightLength === 0) {
      setMessage("Clip တစ်ခုလုံး ဖျက်ရန် Delete Part ကို အသုံးပြုပါ။");
      return;
    }
    const remaining: [number, number][] = [];
    if (leftLength > 0) remaining.push([currentClip.start, rangeFrom]);
    if (rightLength > 0) remaining.push([rangeTo, clipEnd]);
    setBusy(true);
    setMessage("ရွေးထားသောအပိုင်းကို ဖယ်ပြီး video ကို ပြန်ဆက်နေပါတယ်။ အချိန်ယူနိုင်ပါတယ်…");
    const ffmpeg = new FFmpeg();
    let lastError = "";
    ffmpeg.on("log", ({ message: log }) => { if (/error|invalid|failed/i.test(log)) lastError = log; });
    try {
      await loadEngine(ffmpeg);
      await ffmpeg.createDir("/inputs");
      await ffmpeg.mount("WORKERFS" as FFFSType, { blobs: [{ name: "source", data: currentClip.file }] }, "/inputs");
      const info = await probe(ffmpeg, "/inputs/source", 0);
      const filters: string[] = [];
      const labels: string[] = [];
      remaining.forEach(([from, to], index) => {
        filters.push(`[0:v]trim=start=${from}:end=${to},setpts=PTS-STARTPTS,scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p[v${index}]`);
        if (info.audio) filters.push(`[0:a]atrim=start=${from}:end=${to},asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=duration=${to - from}[a${index}]`);
        labels.push(`[v${index}]${info.audio ? `[a${index}]` : ""}`);
      });
      filters.push(`${labels.join("")}concat=n=${remaining.length}:v=1:a=${info.audio ? 1 : 0}[outv]${info.audio ? "[outa]" : ""}`);
      const args = ["-i", "/inputs/source", "-filter_complex", filters.join(";"), "-map", "[outv]"];
      if (info.audio) args.push("-map", "[outa]", "-c:a", "aac", "-b:a", "128k");
      args.push("-c:v", "libx264", "-preset", "ultrafast", "-crf", "23", "-threads", "1", "-movflags", "+faststart", "cut.mp4");
      await checkExec(ffmpeg, args);
      const data = await ffmpeg.readFile("cut.mp4");
      if (typeof data === "string" || !data.length) throw new Error("ဖြတ်ပြီးသား video ဖိုင် မရရှိပါ။");
      const file = new File([new Uint8Array(data)], `${currentClip.file.name.replace(/\.[^.]+$/, "")}-cut.mp4`, { type: "video/mp4" });
      await validatePreviewFile(file);
      const id = crypto.randomUUID();
      const replacement: Clip = { id, sourceId: id, file, start: 0, end: null, rangeStart: 0, rangeEnd: null };
      rememberClips();
      setClips((items) => items.map((item, index) => index === selected ? replacement : item));
      setMessage("သတ်မှတ်အပိုင်းကို ဖျက်ထုတ်ပြီး ကျန်အပိုင်းများကို ပြန်ဆက်ပြီးပါပြီ");
    } catch (error) {
      setMessage(`Cut Out မအောင်မြင်ပါ။ မူလ clip ကို မပြောင်းလဲထားပါ။ ${error instanceof Error ? error.message : ""}${lastError ? ` ${lastError}` : ""}`);
    } finally { ffmpeg.terminate(); setBusy(false); }
  }

  function splitAtPlayhead() {
    if (!currentClip || currentClip.photo || !Number.isFinite(time)) return;
    const clipEnd = currentClip.end ?? duration;
    const splitTime = time;
    if (splitTime <= currentClip.start + 0.05 || splitTime >= clipEnd - 0.05) {
      setMessage("Clip အတွင်းပိုင်းရှိ နေရာတွင် playback ကိုရပ်ပြီး Split ကိုနှိပ်ပါ။");
      return;
    }
    const left = {
      ...currentClip, id: crypto.randomUUID(), sourceId: currentClip.sourceId ?? currentClip.id,
      start: currentClip.start, end: splitTime, rangeStart: currentClip.start, rangeEnd: splitTime,
    };
    const right = {
      ...currentClip, id: crypto.randomUUID(), sourceId: currentClip.sourceId ?? currentClip.id,
      start: splitTime, end: currentClip.end ?? clipEnd, rangeStart: splitTime, rangeEnd: clipEnd,
    };
    rememberClips();
    setClips((items) => [...items.slice(0, selected), left, right, ...items.slice(selected + 1)]);
    setSelected(selected + 1);
    setMessage(`Clip ကို ${splitTime.toFixed(2)} စက္ကန့်မှာ နှစ်ပိုင်းဖြတ်ပြီးပါပြီ။ မလိုတဲ့အပိုင်းကို ရွေးပြီး Delete Part ကိုနှိပ်ပါ။`);
  }

  function setCaptionPreset(preset: Caption["preset"]) {
    const styles: Record<Caption["preset"], Partial<Caption>> = {
      custom: { preset },
      "white-outline": { preset, color: "#ffffff", outline: true, outlineColor: "#000000", outlineWidth: 2, shadow: true, background: false },
      "yellow-outline": { preset, color: "#ffeb3b", outline: true, outlineColor: "#000000", outlineWidth: 2, shadow: true, background: false },
      "black-box": { preset, color: "#ffffff", outline: false, shadow: false, background: true, backgroundColor: "#000000", backgroundOpacity: 78 },
      "shake-pop": { preset, color: "#ffffff", outline: true, outlineColor: "#000000", outlineWidth: 2, shadow: true, background: false },
    };
    updateCaption(styles[preset]);
  }

  async function importFont(file?: File) {
    if (!file) return;
    const request = ++fontRequest.current;
    try {
      const face = new FontFace("RecapKitImported", await file.arrayBuffer());
      await face.load();
      if (request !== fontRequest.current) return;
      if (importedFace.current) document.fonts.delete(importedFace.current);
      document.fonts.add(face);
      importedFace.current = face;
      setFont(file);
      setFontFamily("RecapKitImported");
      setMessage(`Font: ${file.name}`);
    } catch { if (request === fontRequest.current) setMessage("Font ဖိုင်ကို ဖွင့်မရပါ။ .ttf / .otf ဖိုင်ကို သုံးပါ။"); }
  }

  async function recordVoice() {
    if (recording) { recorder.current?.stop(); return; }
    setRecordingPending(true);
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") throw new Error("Microphone recording မရနိုင်ပါ။");
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks: Blob[] = [];
      const instance = new MediaRecorder(stream);
      recorder.current = instance;
      instance.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      instance.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        setRecording(false);
        if (chunks.length) { setVoice(new Blob(chunks, { type: instance.mimeType })); setMessage("အသံသွင်းပြီးပါပြီ။"); }
        else setMessage("အသံဖိုင် မရရှိပါ။ ထပ်ကြိုးစားပါ။");
      };
      instance.start();
      setRecording(true);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Microphone permission မရပါ။"); }
    finally { setRecordingPending(false); }
  }

  async function newProject() {
    if (!window.confirm("သိမ်းထားသော project နှင့် media အားလုံးကို ဖျက်ပြီး project အသစ် စမလား။")) return;
    const previousState = draftState;
    draftGeneration.current++;
    setDraftState("clearing");
    try {
      try { await draftWrite.current; } catch { /* The failed save has already been reported. */ }
      await clearDraft();
      savedMedia.current = new Map();
      fontRequest.current++;
      if (importedFace.current) document.fonts.delete(importedFace.current);
      importedFace.current = null;
      setClips([]); setSelected(0); setClipHistory([]); setDuration(0); setSpeed(1);
      setCaptionDrafts({});
      setCaptions([]); setCaptionIndex(0); setFont(null); setFontFamily("Noto Sans Myanmar");
      setMusic(null); setVoice(null); setMusicVolume(0.17); setVoiceVolume(1); setRatio("16:9"); setResolution("720p"); setFps(30);
      setBrightness(100); setContrast(100); setSaturation(100); setFilter("none"); setTool("cut");
      setPreview(null); setTime(0); setMessage("");
      skipSave.current = true;
      setSaveStatus("Draft ဖျက်ပြီး project အသစ် စတင်ပါပြီ။");
      setDraftState("ready");
    } catch (error) {
      setSaveStatus(`Draft ဖျက်မရပါ။ ${error instanceof Error ? error.message : ""}`);
      setDraftState(previousState === "error" ? "error" : "ready");
    }
  }

  async function saveVideo(blob: Blob) {
    if (savingVideo) return;
    setSavingVideo(true);
    try {
      const bridge = nativeExportBridge();
      if (bridge) {
        const name = await saveNativeVideo(bridge, blob, "clipnest-video.mp4");
        setNativeSaved(true);
        setMessage(`Downloads ဖိုဒါထဲသို့ သိမ်းဆည်းပြီးပါပြီ! ${name}`);
      } else if (Capacitor.getPlatform() === "android") {
        throw new Error("Android download bridge is unavailable. Rebuild and reinstall the app.");
      } else {
        download(blob, "clipnest-video.mp4");
      }
    } catch (error) {
      setMessage(`Video သိမ်းမရပါ။ ${error instanceof Error ? error.message : String(error)}`);
    } finally { setSavingVideo(false); }
  }

  function shareVideo() {
    try {
      const bridge = nativeExportBridge();
      if (!bridge) throw new Error("Android share is unavailable.");
      shareNativeVideo(bridge);
    } catch (error) { setMessage(`Share မလုပ်နိုင်ပါ။ ${error instanceof Error ? error.message : String(error)}`); }
  }

  async function render(extractAudio = false) {
    if (!clips.length || busy) return;
    if (!extractAudio && logoLoading) { setMessage("Logo ပြင်ဆင်ပြီးသည်အထိ စောင့်ပါ။"); return; }
    if (extractAudio && currentClip?.photo) {
      setMessage("ဓာတ်ပုံတွင် audio မပါပါ။");
      return;
    }
    if (!currentClip.photo && (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end > duration)) {
      setMessage("Trim start/end ကို video ကြာချိန်အတွင်း မှန်ကန်စွာ ရွေးပါ။");
      return;
    }
    setBusy(true);
    setMessage("Offline engine ကို ဖွင့်နေပါတယ်…");
    const ffmpeg = new FFmpeg();
    const controller = new AbortController();
    const checkCancelled = () => {
      if (controller.signal.aborted) throw new DOMException("Export cancelled.", "AbortError");
    };
    let permission: Promise<NotificationPermission> | null = null;
    if (!extractAudio) {
      exportJob.current = { ffmpeg, controller };
      setExportProgress(0);
      setExportMode("CPU Compatibility Mode");
      setExportWarning("");
      if ("Notification" in window) {
        try {
          permission = Notification.permission === "default"
            ? Notification.requestPermission()
            : Promise.resolve(Notification.permission);
          permission = permission.catch((error) => {
            setExportWarning(`Notification permission မတောင်းနိုင်ပါ။ ${error instanceof Error ? error.message : ""}`);
            return "denied";
          });
        } catch (error) {
          setExportWarning(`Notification permission မတောင်းနိုင်ပါ။ ${error instanceof Error ? error.message : ""}`);
        }
      } else setExportWarning("Notification ကို ဤ browser တွင် မရနိုင်ပါ။");
      void acquireWakeLock(controller);
    }
    let lastError = "";
    ffmpeg.on("log", ({ message: log }) => { if (/error|invalid|failed/i.test(log)) lastError = log; });
    try {
      await loadEngine(ffmpeg);
      checkCancelled();
      const selectedClips = extractAudio ? [currentClip] : clips;
      const [width, height] = dimensions(ratio, resolution);
      const inputs: { name: string; data: Blob }[] = [];
      for (const [i, clip] of selectedClips.entries()) {
        checkCancelled();
        inputs.push({ name: clip.photo ? `clip${i}.png` : `clip${i}`, data: clip.photo ? await photoAsPng(clip.file, width, height, clip.photo, clip.imageDataUrl) : clip.file });
      }
      if (!extractAudio && music) inputs.push({ name: "music", data: music });
      if (!extractAudio && voice) inputs.push({ name: "voice", data: new File([voice], "voice", { type: voice.type }) });
      await ffmpeg.createDir("/inputs");
      await ffmpeg.mount("WORKERFS" as FFFSType, { blobs: inputs }, "/inputs");
      const infos: { duration: number; audio: boolean }[] = [];
      for (let i = 0; i < selectedClips.length; i++) {
        checkCancelled();
        setMessage(`Video ${i + 1}/${selectedClips.length} ကို ပြင်ဆင်နေပါတယ်…`);
        const photo = selectedClips[i].photo;
        infos.push(photo ? { duration: photo.duration, audio: false } : await probe(ffmpeg, `/inputs/clip${i}`, i));
      }
      if (extractAudio) {
        if (!infos[0].audio) throw new Error("ဒီ video ထဲမှာ အသံမပါပါ။");
        await checkExec(ffmpeg, ["-i", "/inputs/clip0", "-vn", "-c:a", "libmp3lame", "-b:a", "192k", "audio.mp3"]);
        const data = await ffmpeg.readFile("audio.mp3");
        if (typeof data === "string") throw new Error("Audio output is invalid.");
        download(new Blob([new Uint8Array(data)], { type: "audio/mpeg" }), "clipnest-audio.mp3");
      } else {
        const args: string[] = [];
        selectedClips.forEach((clip, i) => {
          if (clip.photo) args.push("-loop", "1", "-framerate", String(fps), "-i", `/inputs/clip${i}.png`);
          else args.push("-i", `/inputs/clip${i}`);
        });
        let nextInput = selectedClips.length;
        const musicIndex = music ? nextInput++ : -1;
        const voiceIndex = voice ? nextInput++ : -1;
        if (music) args.push("-stream_loop", "-1", "-i", "/inputs/music");
        if (voice) args.push("-i", "/inputs/voice");

        const filters: string[] = [];
        const audioFilters: string[] = [];
        const labels: string[] = [];
        const overlays: { caption: Caption; canvas: HTMLCanvasElement }[] = [];
        infos.forEach((info, i) => {
          const from = selectedClips[i].start;
          const to = Math.min(selectedClips[i].end ?? info.duration, info.duration);
          const length = to - from;
          if (from < 0 || !Number.isFinite(from) || !Number.isFinite(to) || length <= 0) throw new Error(`Clip ${i + 1} has an invalid trim range.`);
          filters.push(selectedClips[i].photo
            ? photoVideoFilter(i, selectedClips[i], width, height, fps)
            : `[${i}:v]trim=start=${from}:end=${to},setpts=PTS-STARTPTS,scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,fps=${fps},format=yuv420p[v${i}]`);
          const audioFilter = info.audio
            ? `[${i}:a]atrim=start=${from}:end=${to},asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=duration=${length}[a${i}]`
            : `anullsrc=r=48000:cl=stereo,atrim=duration=${length}[a${i}]`;
          filters.push(audioFilter);
          audioFilters.push(audioFilter);
          labels.push(`[v${i}][a${i}]`);
        });
        const outputDuration = infos.reduce((total, info, i) =>
          total + Math.min(selectedClips[i].end ?? info.duration, info.duration) - selectedClips[i].start, 0) / speed;
        filters.push(`${labels.join("")}concat=n=${infos.length}:v=1:a=1[joinedv][joineda]`);
        audioFilters.push(`${infos.map((_, i) => `[a${i}]`).join("")}concat=n=${infos.length}:v=0:a=1[joineda]`);
        const filterOptions = filter === "mono" ? ",hue=s=0" : filter === "vivid" ? ",eq=contrast=1.12:saturation=1.35" : filter === "warm" ? ",colorbalance=rs=.08:bs=-.04" : filter === "cool" ? ",colorbalance=rs=-.04:bs=.08" : "";
        filters.push(`[joinedv]setpts=PTS/${speed},eq=brightness=${(brightness - 100) / 100}:contrast=${contrast / 100}:saturation=${saturation / 100}${filterOptions}[adjusted]`);
        filters.push(`[joineda]atempo=${speed}[baseaudio]`);
        audioFilters.push(`[joineda]atempo=${speed}[baseaudio]`);
        let videoOutput = "[adjusted]";
        const visibility = captionVisibility(captions);
        for (const [index, item] of captions.entries()) {
          if (!item.text.trim()) continue;
          if (item.end <= item.start) throw new Error("စာတန်း အဆုံးချိန်ကို စတင်ချိန်ထက် ပိုထားပါ။");
          if (!visibility[index].length) continue;
          const fontSize = Math.max(12, Math.round(item.size * height / 720));
          const captionFont = `${item.fontWeight} ${fontSize}px "${fontFamily}"`;
          await document.fonts.load(captionFont, item.text);
          checkCancelled();
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(width * item.width / 100));
          const ctx = canvas.getContext("2d");
          if (!ctx) throw new Error("Text rendering မရပါ။");
          ctx.font = captionFont;
          const lines = wrapCaptionText(ctx, item.text, canvas.width - 12);
          const lineHeight = fontSize * 1.35;
          const padding = item.background ? Math.max(8, fontSize * 0.28) : 0;
          canvas.height = Math.ceil(lines.length * lineHeight + padding * 2);
          ctx.font = captionFont;
          ctx.textAlign = "center"; ctx.textBaseline = "middle";
          const textX = canvas.width / 2;
          const textTop = padding + (canvas.height - padding * 2 - lines.length * lineHeight) / 2 + lineHeight / 2;
          if (item.background) {
            const boxWidth = Math.min(canvas.width, Math.max(...lines.map((line) => ctx.measureText(line).width)) + padding * 2);
            ctx.fillStyle = item.backgroundColor;
            ctx.globalAlpha = item.backgroundOpacity / 100;
            ctx.fillRect(textX - boxWidth / 2, 0, boxWidth, canvas.height);
            ctx.globalAlpha = 1;
          }
          ctx.fillStyle = item.color;
          ctx.strokeStyle = item.outlineColor;
          ctx.lineWidth = outlineWidthForFont(item.size, item.outlineWidth, fontSize);
          ctx.lineJoin = "round";
          ctx.shadowColor = item.shadow ? "rgba(0,0,0,.8)" : "transparent";
          ctx.shadowBlur = item.shadow ? Math.max(2, fontSize * 0.12) : 0;
          ctx.shadowOffsetY = item.shadow ? Math.max(1, fontSize * 0.06) : 0;
          lines.forEach((line, lineIndex) => {
            const y = textTop + lineIndex * lineHeight;
            if (item.outline) ctx.strokeText(line, textX, y);
            ctx.fillText(line, textX, y);
          });
          overlays.push({ caption: item, canvas });
          const image = await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Text image မပြုလုပ်နိုင်ပါ။")), "image/png"));
          checkCancelled();
          const path = `overlay${index}.png`;
          const imageData = await fetchFile(image);
          checkCancelled();
          await ffmpeg.writeFile(path, imageData);
          args.push("-loop", "1", "-i", path);
          const output = `[textv${index}]`;
          const textLayer = `[${nextInput++}:v]`;
          let positionedLayer = textLayer;
          if (item.preset === "shake-pop") {
            const scaled = `[caption${index}]`;
            const pop = `1+0.12*exp(-8*max(0,t-${item.start}))`;
            filters.push(`${textLayer}scale=w='iw*(${pop})':h='ih*(${pop})':eval=frame${scaled}`);
            positionedLayer = scaled;
          }
          const x = item.preset === "shake-pop"
            ? `(W-w)*${item.x / 100}+sin(t*60)*8`
            : `(W-w)*${item.x / 100}`;
          const enabled = visibility[index].map(({ start, end }) => `gte(t,${start})*lt(t,${end})`).join("+");
          filters.push(`${videoOutput}${positionedLayer}overlay=x='${x}':y='(H-h)*${item.y / 100}':shortest=1:enable='${enabled}'${output}`);
          videoOutput = output;
        }
        let watermark: { canvas: HTMLCanvasElement; x: number; y: number } | null = null;
        if (logo) {
          const canvas = await watermarkCanvas(logo, width);
          checkCancelled();
          const { x, y } = watermarkPosition(width, height, canvas.width, canvas.height, logo);
          watermark = { canvas, x, y };
          const image = await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Cannot prepare the logo image.")), "image/png"));
          checkCancelled();
          await ffmpeg.writeFile("watermark.png", await fetchFile(image));
          args.push("-loop", "1", "-i", "watermark.png");
          filters.push(`${videoOutput}[${nextInput++}:v]overlay=x=${x}:y=${y}:shortest=1[watermarked]`);
          videoOutput = "[watermarked]";
        }
        const extra = [musicIndex, voiceIndex].filter((i) => i >= 0);
        let audioOutput = "[baseaudio]";
        if (extra.length) {
          const mix = extraAudioFilters(musicIndex, voiceIndex, musicVolume, voiceVolume);
          filters.push(...mix);
          audioFilters.push(...mix);
          audioOutput = "[outa]";
        }
        args.push("-filter_complex", filters.join(";"), "-map", videoOutput, "-map", audioOutput, "-c:v", "libx264", "-preset", "ultrafast", "-crf", "23", "-threads", "1", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", "output.mp4");
        let exportComplete = false;
        const unadjusted = brightness === 100 && contrast === 100 && saturation === 100 && filter === "none";
        const hasPhotos = selectedClips.some((clip) => !!clip.photo);
        if (!hasPhotos && unadjusted && speed === 1 && !overlays.length && !watermark && !music && !voice) {
          try {
            setExportMode("Checking Fast Stream Copy");
            setMessage("Clip compatibility ကို စစ်နေပါတယ်…");
            exportComplete = await tryStreamCopy(ffmpeg, selectedClips, infos.map((info) => info.duration), width, height, fps, controller.signal);
            if (exportComplete) setExportMode("Fast Stream Copy");
          } catch (error) {
            checkCancelled();
            console.warn("Stream copy failed; switching to re-encoding:", error);
          }
        }
        if (!exportComplete && (!hasPhotos || unadjusted)) {
          try {
            setExportMode("WebCodecs Hardware Preferred Mode");
            setMessage("WebCodecs ဖြင့် video render လုပ်နေပါတယ်…");
            const video = await renderHardwareVideo({
              clips: selectedClips, durations: infos.map((info) => info.duration),
              photoInputs: selectedClips.map((clip, i) => clip.photo ? inputs[i].data : null),
              width, height, fps, speed, overlays, watermark,
              colorFilter: unadjusted ? null : colorPreview,
              signal: controller.signal,
              onProgress: (progress) => setExportProgress(Math.min(79, Math.floor(progress * 80))),
            });
            checkCancelled();
            await ffmpeg.writeFile("hardware-video.mp4", video);
            const audioArgs: string[] = [];
            selectedClips.forEach((clip, i) => audioArgs.push("-i", `/inputs/clip${i}${clip.photo ? ".png" : ""}`));
            if (music) audioArgs.push("-stream_loop", "-1", "-i", "/inputs/music");
            if (voice) audioArgs.push("-i", "/inputs/voice");
            audioArgs.push("-filter_complex", audioFilters.join(";"), "-map", audioOutput, "-vn", "-c:a", "aac", "-b:a", "128k", "hardware-audio.m4a");
            setExportProgress(80);
            setMessage("Audio ကို ပြင်ဆင်နေပါတယ်…");
            await checkExec(ffmpeg, audioArgs);
            checkCancelled();
            setExportProgress(95);
            await checkExec(ffmpeg, ["-i", "hardware-video.mp4", "-i", "hardware-audio.m4a", "-map", "0:v:0", "-map", "1:a:0", "-c", "copy", "-movflags", "+faststart", "output.mp4"]);
            exportComplete = true;
          } catch (error) {
            checkCancelled();
            console.warn("WebCodecs export failed; switching to FFmpeg:", error);
            setMessage("WebCodecs မရနိုင်သဖြင့် CPU compatibility mode သို့ ပြောင်းနေပါတယ်။");
            setExportProgress(0);
          }
        }
        if (!exportComplete) {
          setExportMode("CPU Compatibility Mode");
          ffmpeg.on("progress", ({ time: outputTime }) => {
            if (!controller.signal.aborted) setExportProgress((previous) => calculateExportProgress(outputTime, outputDuration, previous ?? 0));
          });
          await checkExec(ffmpeg, args);
        }
        checkCancelled();
        const data = await ffmpeg.readFile("output.mp4");
        checkCancelled();
        if (typeof data === "string" || !data.length) throw new Error("Video output is invalid.");
        const blob = new Blob([new Uint8Array(data)], { type: "video/mp4" });
        try {
          await saveExport(blob, controller.signal);
        } catch (error) {
          checkCancelled();
          setSavedExport(blob);
          setNativeSaved(false);
          setNativeSaved(false);
          setExportStored(false);
          throw new Error(`Video ပြီးသော်လည်း ပြန်သိမ်းမရပါ။ Download ခလုတ်ဖြင့် ချက်ချင်းသိမ်းပါ။ ${error instanceof Error ? error.message : ""}`);
        }
        checkCancelled();
        setSavedExport(blob);
        setExportStored(true);
        setExportProgress(100);
        if (document.visibilityState === "visible" && Capacitor.getPlatform() !== "android") download(blob, "clipnest-video.mp4");
        if (permission) void notifyExport(permission);
      }
      setMessage(extractAudio ? "MP3 audio ထုတ်ပြီးပါပြီ။" : "Video export ပြီးပါပြီ။");
    } catch (error) {
      if (controller.signal.aborted) setMessage("Export ကို ရပ်လိုက်ပါပြီ။");
      else setMessage(`${error instanceof Error ? error.message : "Offline export မအောင်မြင်ပါ။"}${lastError ? ` ${lastError}` : ""}`);
    } finally {
      ffmpeg.terminate();
      if (!extractAudio) {
        exportJob.current = null;
        const lock = wakeLock.current;
        wakeLock.current = null;
        if (lock) void lock.release().catch((error) => setExportWarning(`Wake Lock ပြန်လွှတ်မရပါ။ ${error instanceof Error ? error.message : ""}`));
      }
      setBusy(false);
    }
  }

  const colorPreview = `brightness(${brightness}%) contrast(${contrast}%) saturate(${saturation}%)${filter === "mono" ? " grayscale(1)" : filter === "warm" ? " sepia(.2)" : filter === "cool" ? " hue-rotate(10deg)" : filter === "vivid" ? " saturate(1.35)" : ""}`;

  if (draftState === "loading" || draftState === "clearing") {
    return <main className="editor-app"><p className="editor-message" role="status">{draftState === "loading" ? "Project draft ပြန်ဖွင့်နေပါတယ်…" : "Draft ဖျက်နေပါတယ်…"}</p></main>;
  }

  return (
    <main className="editor-app">
      <header className="editor-header">
        <div className="editor-brand"><span><Clapperboard size={22} /></span><div><strong>ClipNest</strong><small>LOCAL VIDEO STUDIO</small></div></div>
        <button type="button" className="editor-secondary" disabled={busy || recording || recordingPending || captionBusy || splitBusy} onClick={() => void newProject()}>Clear Draft / New Project</button>
      </header>
      {saveStatus && <p className="editor-draft-status" role="status">{saveStatus}</p>}
      {exportWarning && <p className="editor-message" role="status">{exportWarning}</p>}
      {savedExport && <div className="editor-export-status">
        <button type="button" className="editor-primary" disabled={savingVideo} onClick={() => void saveVideo(savedExport)}><Download size={16} /> {savingVideo ? "Saving..." : "Download video"}</button>
        {nativeSaved && <button type="button" className="editor-secondary" onClick={shareVideo}>Share video</button>}
        <button type="button" className="editor-secondary" disabled={busy} onClick={() => {
          const discard = exportStored ? clearExport().then(() => null) : loadExport();
          void discard.then((blob) => { setSavedExport(blob); setExportStored(true); }).catch((error) => setExportWarning(`Export ဖျက်မရပါ။ ${error instanceof Error ? error.message : ""}`));
        }}>{exportStored ? "Delete saved export" : "Discard unsaved export"}</button>
      </div>}
      <div className="editor-layout">
        <nav className="editor-nav" aria-label="Editing tools">
          <fieldset className="editor-controls" disabled={busy || splitBusy}>
          <div className="editor-nav-title">EDITING TOOLS</div>
          {tools.map(({ id, name, icon: Icon }) => (
            <button type="button" className={tool === id ? "active" : ""} key={id} onClick={() => setTool(id)} aria-current={tool === id ? "page" : undefined}>
              <Icon size={20} /><span>{name}</span>
            </button>
          ))}
          </fieldset>
        </nav>
        <div className="editor-main">
          <section className="editor-preview-card" aria-label="Video preview">
            <fieldset className="editor-controls" disabled={busy || splitBusy}>
            <div className="editor-section-head"><div><span className="editor-kicker">YOUR WORKSPACE</span><h1>Video preview</h1></div>
              <label className="editor-upload"><Upload size={15} /> {clips.length ? "Change clip" : "Choose video or photo"}<input type="file" accept="video/*,image/*,.heic,.heif,.mkv" onChange={(event) => { autoPlayNext.current = false; void replaceClip(event.target.files?.[0], currentClip?.id); event.target.value = ""; }} /></label>
            </div>
            <div ref={previewFrame} className="editor-preview" style={{ aspectRatio: ratio.replace(":", " / ") }}>
              {preview && currentClip && preview.id === currentClip.id ? (
                <>
                  {currentClip.photo ? <PhotoPreview key={`${currentClip.id}:${currentClip.photo.duration}`} url={preview.url} photo={currentClip.photo} width={dimensions(ratio, "720p")[0]} height={dimensions(ratio, "720p")[1]} seekTo={photoSeek?.clipId === currentClip.id ? photoSeek : null} speed={speed} autoPlay={autoPlayNext.current} colorFilter={colorPreview} onPlayback={setPreviewPlaying} onTime={(position) => { autoPlayNext.current = false; setTime(position); }} onSeekApplied={() => setPhotoSeek(null)} onFinish={advancePreview} onError={() => setMessage("ဓာတ်ပုံကို ဖွင့်မရပါ။ အခြားဖိုင်တစ်ခု ရွေးပါ။")} /> :
                  <video ref={videoRef} key={currentClip.id} src={preview.url} controls playsInline style={{ filter: colorPreview, objectFit: "cover" }} onLoadedMetadata={(event) => {
                    const length = event.currentTarget.duration;
                    if (Number.isFinite(length)) {
                      setDuration(length);
                      if (currentClip.end === null) setTrimEndText(length.toFixed(3));
                      else if (currentClip.end - currentClip.start < 0.05) {
                        const restoredEnd = Math.min(currentClip.rangeEnd ?? length, length);
                        if (restoredEnd - currentClip.start >= 0.05) {
                          setClips((items) => items.map((item, index) => index === selected ? { ...item, end: restoredEnd } : item));
                          setTrimEndText(restoredEnd.toFixed(3));
                          setMessage("End trim တန်ဖိုးက အလွန်တိုနေလို့ အသုံးပြုနိုင်သော clip အဆုံးသို့ ပြန်ပြင်ထားပါသည်။");
                        }
                      }
                      if (pendingJump.current?.clipId === currentClip.id) {
                        event.currentTarget.currentTime = pendingJump.current.time;
                        setTime(pendingJump.current.time);
                        pendingJump.current = null;
                      } else if (currentClip.start > 0) event.currentTarget.currentTime = currentClip.start;
                    }
                    event.currentTarget.playbackRate = speed;
                    if (autoPlayNext.current) {
                      autoPlayNext.current = false;
                      void event.currentTarget.play().catch(() => setMessage("နောက် clip ကို ဖွင့်ရန် Play နှိပ်ပါ။"));
                    }
                  }} onPlay={(event) => {
                    previewingTrimStart.current = false;
                    const video = event.currentTarget;
                    video.playbackRate = speed;
                    setPreviewPlaying(true);
                    if (video.currentTime < currentClip.start || (currentClip.end !== null && video.currentTime >= currentClip.end)) {
                      video.currentTime = currentClip.start;
                    }
                  }} onTimeUpdate={(event) => {
                    const video = event.currentTarget;
                    if (previewingTrimStart.current && video.paused) { setTime(video.currentTime); return; }
                    const clipEnd = currentClip.end ?? duration;
                    if (currentClip.end !== null && video.currentTime >= clipEnd) {
                      const wasPlaying = !video.paused;
                      video.pause();
                      video.currentTime = clipEnd;
                      if (wasPlaying) advancePreview();
                    }
                    if (video.currentTime < currentClip.start) video.currentTime = currentClip.start;
                    setTime(video.currentTime);
                  }} onSeeked={(event) => {
                    const video = event.currentTarget;
                    if (previewingTrimStart.current && video.paused) { setTime(video.currentTime); return; }
                    const clipEnd = currentClip.end ?? duration;
                    if (video.currentTime < currentClip.start) video.currentTime = currentClip.start;
                    else if (currentClip.end !== null && video.currentTime > clipEnd) video.currentTime = clipEnd;
                    setTime(video.currentTime);
                  }} onPause={() => setPreviewPlaying(false)} onEnded={advancePreview} onError={() => { setPreviewPlaying(false); setMessage("Video preview ကို ဖွင့်မရပါ။"); }} />}
                  {activeCaption >= 0 && (() => {
                    const item = captions[activeCaption];
                    const fontSize = item.size * previewHeight / 720;
                    return <span key={item.id} className="editor-overlay" style={{
                      left: `${(100 - item.width) * item.x / 100}%`, top: `${item.y}%`, width: `${item.width}%`, transform: `translateY(-${item.y}%)`,
                      color: item.color, fontFamily, fontWeight: item.fontWeight, fontSize: `${fontSize}px`,
                      WebkitTextStroke: item.outline ? `${outlineWidthForFont(item.size, item.outlineWidth, fontSize)}px ${item.outlineColor}` : "0 transparent",
                      textShadow: item.shadow ? "0 2px 4px rgba(0,0,0,.8)" : "none",
                      backgroundColor: item.background ? `${item.backgroundColor}${Math.round(item.backgroundOpacity * 2.55).toString(16).padStart(2, "0")}` : "transparent",
                      padding: item.background ? "0.2em 0.35em" : 0,
                    }}><span className={item.preset === "shake-pop" ? "editor-overlay--shake-pop" : undefined}>{item.text}</span></span>;
                  })()}
                  {logo && <>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img className="editor-watermark-preview" src={logo.dataUrl} alt="Channel logo overlay" onError={() => setMessage("သိမ်းထားသော logo ကို ဖွင့်မရပါ။ Logo ကို ပြန်ရွေးပါ။")} style={{
                      width: `${logo.size}%`, opacity: logo.opacity / 100,
                      [logo.corner.endsWith("right") ? "right" : "left"]: `${logo.marginX}%`,
                      [logo.corner.startsWith("bottom") ? "bottom" : "top"]: `${logo.marginY}%`,
                    }} />
                  </>}
                </>
              ) : <div className="editor-empty"><Film size={34} /><strong>သင့် video ကို ရွေးပါ</strong><small>Video ဖိုင်များကို ဒီစက်ပေါ်မှာပဲ တည်းဖြတ်ပါတယ်။</small></div>}
            </div>
            {currentClip && <div className="editor-file">{currentClip.file.name} <span>{duration ? `${duration.toFixed(2)} sec` : ""}</span></div>}
            {currentClip && timelineTime === null && <p className="editor-hint">Preview timing အတွက် အရင် video ၏ ကြာချိန်ကို ဖတ်ရန် စောင့်ပါ။ Audio နှင့် စာတန်း preview ခေတ္တရပ်ထားပါသည်။</p>}
            {tool === "cut" && currentClip && !currentClip.photo && duration > 0 && <div className="editor-trim-range">
              <div className="editor-trim-range-label"><strong>Selected range</strong><span>{validRange ? `${rangeFrom.toFixed(2)}–${rangeTo.toFixed(2)} sec` : "Start / End အချိန် မှန်ကန်စွာ ရွေးပါ"}</span></div>
              <div className="editor-trim-track" role="img" aria-label={validRange ? `Selected range ${rangeFrom.toFixed(2)} to ${rangeTo.toFixed(2)} seconds of ${duration.toFixed(2)} seconds` : "No valid range selected"}>
                {validRange && <div className="editor-trim-highlight" style={{ left: `${rangeFrom / duration * 100}%`, width: `${(rangeTo - rangeFrom) / duration * 100}%` }} />}
                <div className="editor-trim-playhead" style={{ left: `${Math.min(100, Math.max(0, time / duration * 100))}%` }} />
              </div>
              <div className="editor-trim-range-label"><span>0 sec</span><span>{duration.toFixed(2)} sec</span></div>
              <p>လိမ္မော်ရောင်သည် ရွေးထားသော အပိုင်းဖြစ်သည်။ Apply Trim သည် ထိုအပိုင်းကိုထားပြီး Cut Out Range သည် ထိုအပိုင်းကို ဖယ်ရှားမည်။</p>
            </div>}
            </fieldset>
          </section>
          <section className="editor-panel" aria-live="polite">
            <div className="editor-section-head"><div><span className="editor-kicker">EDITING TOOLS</span><h2>{tools.find((item) => item.id === tool)?.name}</h2></div><span className="editor-local">LOCAL</span></div>
            <fieldset className="editor-controls" disabled={busy || splitBusy}>
            {tool === "ai" && <AIScript idea={aiIdea} setIdea={setAiIdea} verifiedKey={verifiedGeminiKey} setVerifiedKey={setVerifiedGeminiKey} />}
            {tool === "cut" && <div className="editor-fields">
              <p>ရွေးထားသော clip ၏ အစ၊ အဆုံးနှင့် အမြန်နှုန်းကို ပြင်ပါ။</p>
              {currentClip?.photo && <p className="editor-hint">ဓာတ်ပုံကြာချိန်ကို Merge Clips တွင် ပြင်ပါ။</p>}
              <div className="editor-field-grid"><label>Start (seconds)<input type="number" disabled={!!currentClip?.photo} min={currentClip?.rangeStart ?? 0} max={currentClip?.rangeEnd ?? duration} step="0.1" value={trimStartText} onChange={(event) => previewTrimStart(event.target.value)} /></label>
                <label>End (seconds)<input type="number" disabled={!!currentClip?.photo} min={currentClip?.rangeStart ?? 0} max={currentClip?.rangeEnd ?? duration} step="0.1" value={trimEndText} onChange={(event) => setTrimEndText(event.target.value)} /></label>
                <label>Speed<select value={speed} onChange={(event) => setSpeed(Number(event.target.value))}><option value={0.5}>0.5×</option><option value={1}>1×</option><option value={1.5}>1.5×</option><option value={2}>2×</option></select></label></div>
              <div className="editor-actions"><button type="button" className="editor-primary" disabled={!currentClip || !!currentClip.photo || !duration} onClick={applyTrim}>Apply Trim</button><button type="button" className="editor-secondary" disabled={!currentClip || !!currentClip.photo || !duration || recording || recordingPending} onClick={() => void cutOutRange()}>Cut Out Range (သတ်မှတ်အပိုင်း ဖြတ်ထုတ်မည်)</button><button type="button" className="editor-secondary" disabled={!clipHistory.length} onClick={undoClipEdit}>Undo (နောက်ပြန်ဆုတ်မည်)</button><button type="button" className="editor-secondary" disabled={!currentClip || !!currentClip.photo || !duration} onClick={splitAtPlayhead}>Split Clip</button><button type="button" className="editor-secondary" disabled={!currentClip} onClick={() => removeClip(selected)}>Delete Part</button></div>
              <p className="editor-hint">Apply Trim ပြီးမှ Preview နှင့် Export တွင် အသုံးပြုပါမည်။ Undo သည် ဤ tab ဖွင့်ထားစဉ် clip ပြင်ဆင်မှုများကို တစ်ဆင့်ချင်း ပြန်ဆုတ်ပါမည်။ Split Clip သည် လက်ရှိ playback နေရာတွင် ခွဲပြီး Delete Part သည် ရွေးထားသောအပိုင်းကို ဖယ်ရှားပါမည်။ Speed သည် video အားလုံးအတွက် ဖြစ်သည်။</p>
            </div>}
            {tool === "merge" && <div className="editor-fields">
              <p>Video နှင့် ဓာတ်ပုံများထည့်ပြီး အပေါ်/အောက် ရွှေ့ကာ အစီအစဉ်ပြောင်းပါ။</p>
              <label className="editor-upload"><Plus size={15} /> Add clips<input type="file" accept="video/*,image/*,.heic,.heif,.mkv" multiple onChange={(event) => { void addClips(event.target.files); event.target.value = ""; }} /></label>
              <ol className="editor-clip-list" ref={clipList}>{clips.map((clip, index) => <li key={clip.id} data-clip-id={clip.id} className={dragTarget === clip.id ? "editor-clip-drop-target" : undefined}>
                <button className="editor-clip-drag" type="button" aria-label={`Drag clip ${index + 1}: ${clip.file.name}`} title="Drag to reorder" disabled={clips.length < 2}
                  onPointerDown={(event) => startClipDrag(event, clip.id)}
                  onPointerMove={(event) => { if (drag.current?.pointerId === event.pointerId) updateDragTarget(event.clientX, event.clientY); }}
                  onPointerUp={(event) => finishClipDrag(event, false)}
                  onPointerCancel={(event) => finishClipDrag(event, true)}
                  onLostPointerCapture={(event) => finishClipDrag(event, true)}><GripVertical size={18} /></button>
                <button className="editor-clip-select" type="button" onClick={() => { if (index !== selected) { autoPlayNext.current = false; setPreviewPlaying(false); setSelected(index); } }} aria-pressed={selected === index}>{index + 1}. {clip.file.name} ({clip.photo ? `${clip.photo.duration}s photo` : `${clip.start.toFixed(2)}–${clip.end === null ? "full" : clip.end.toFixed(2)}s`})</button>
                <label className="editor-clip-position">Position<select aria-label={`Move clip ${index + 1}: ${clip.file.name} to position`} value={index} onChange={(event) => moveClip(index, Number(event.target.value))}>{clips.map((item, position) => <option key={item.id} value={position}>{position + 1}</option>)}</select></label>
                <label className="editor-clip-replace" title="Replace clip"><RefreshCw size={18} /><input type="file" accept="video/*,image/*,.heic,.heif,.mkv" aria-label={`Replace clip ${index + 1}: ${clip.file.name}`} onChange={(event) => { autoPlayNext.current = false; void replaceClip(event.target.files?.[0], clip.id); event.target.value = ""; }} /></label>
                <button type="button" onClick={() => moveClip(index, index - 1)} disabled={index === 0} aria-label={`Move ${clip.file.name} up`}><ChevronUp size={18} /></button>
                <button type="button" onClick={() => moveClip(index, index + 1)} disabled={index === clips.length - 1} aria-label={`Move ${clip.file.name} down`}><ChevronDown size={18} /></button>
                <button type="button" onClick={() => removeClip(index)} aria-label={`Remove ${clip.file.name}`}><X size={18} /></button>
                {clip.photo && <div className="editor-photo-options">
                  <label>Duration (seconds)<input key={`${clip.id}:${clip.photo.duration}`} type="number" min="1" max="120" step="0.1" defaultValue={clip.photo.duration} aria-label={`Duration for ${clip.file.name}`} onBlur={(event) => {
                    const value = Number(event.currentTarget.value);
                    if (!event.currentTarget.value.trim() || !validPhotoDuration(value)) {
                      event.currentTarget.value = String(clip.photo!.duration);
                      setMessage("ဓာတ်ပုံကြာချိန်ကို 1 မှ 120 စက္ကန့်အတွင်း ရွေးပါ။");
                    } else { updatePhoto(index, { duration: value }); setMessage(""); }
                  }} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} /></label>
                  <label className="editor-photo-zoom"><input type="checkbox" checked={clip.photo.zoom} onChange={(event) => updatePhoto(index, { zoom: event.target.checked })} /> Smooth Zoom (Ken Burns)</label>
                  <label>Framing<select value={clip.photo.framing} onChange={(event) => updatePhoto(index, { framing: event.target.value as PhotoSettings["framing"] })}><option value="blur">Fit + Blur BG (ဘောင်အပြည့် + နောက်ခံဝါး)</option><option value="fill">Fill / Crop (ဘောင်အပြည့်ဖြတ်ညှိ)</option><option value="fit">Fit Original (မူရင်းအတိုင်း)</option></select></label>
                  {clip.photo.framing === "fill" && <><label>Horizontal position ({clip.photo.positionX}%)<input type="range" min="0" max="100" value={clip.photo.positionX} onChange={(event) => updatePhoto(index, { positionX: Number(event.target.value) })} /></label><label>Vertical position ({clip.photo.positionY}%)<input type="range" min="0" max="100" value={clip.photo.positionY} onChange={(event) => updatePhoto(index, { positionY: Number(event.target.value) })} /></label></>}
                </div>}
              </li>)}</ol>
              <p className="editor-hint">Export လုပ်ချိန်တွင် clip အားလုံးကို ဤအစီအစဉ်အတိုင်း ဆက်ပါမယ်။</p>
              <p className="editor-hint">Project နှင့် video ဖိုင်အားလုံးကို ဤ browser တွင် auto-save လုပ်ပါမည်။</p>
            </div>}
            {tool === "text" && <div className="editor-fields">
              {verifiedGeminiKey && <span className="editor-badge editor-ai-connected" role="status">Gemini ချိတ်ဆက်ပြီးပါပြီ (Ready)</span>}
              <WatermarkControls logo={logo} loading={logoLoading} onFile={(file) => void selectLogo(file)} onUpdate={(update) => { if (logo) saveLogo({ ...logo, ...update }); }} onRemove={() => saveLogo(null)} />
              <p>Unicode မြန်မာစာကို ရိုက်ပြီး ပြသမည့်အချိန်၊ အရောင်၊ အရွယ်နှင့် နေရာကို ရွေးပါ။</p>
              <p className="editor-hint">စာတန်းအချိန်သည် export video အတွက်ဖြစ်သည်။ Clip များဆက်ခြင်း၊ trim သို့မဟုတ် speed ပြောင်းခြင်းရှိပါက preview အချိန်နှင့် ကွာနိုင်ပါသည်။</p>
              <div className="editor-actions"><button type="button" className="editor-secondary" onClick={() => { setCaptions((items) => [...items, newCaption()]); setCaptionIndex(captions.length); }}>Add subtitle</button>
              <button type="button" className="editor-primary" disabled={captionBusy || recording || recordingPending} onClick={() => void autoCaptions()}>{captionBusy ? "Transcribing…" : "✨ Auto-Captions from Audio (အသံမှ စာတန်းထိုးမည်)"}</button>
              <button type="button" className="editor-secondary" onClick={() => void splitLongText()}>⚡ Split Long Text (စာပိုဒ်ရှည်ခွဲထုတ်မည်)</button></div>
              <p className="editor-hint">Select a subtitle and paste text to split it across the full video (or voiceover if there is no video).</p>
              <p className="editor-hint">Auto-Captions သည် voiceover ကို Google သို့ ပို့ပါသည်။ ဖိုင် 14 MB ထက် မကျော်ရပါ။ စာသားနှင့် အချိန်များကို စစ်ဆေးပါ။</p>
              {captions.length > 0 && <ol className="editor-clip-list">{captions.map((item, index) => <CaptionReviewCard key={item.id} caption={item} initialText={captionDrafts[item.id] ?? item.text} index={index} selected={captionIndex === index} active={activeCaption === index} onSelect={() => setCaptionIndex(index)} onTextChange={(text) => setCaptionDrafts((drafts) => ({ ...drafts, [item.id]: text }))} onSave={(text, start, end) => { setCaptionDrafts((drafts) => { const next = { ...drafts }; delete next[item.id]; return next; }); setCaptions((items) => items.map((entry) => entry.id === item.id ? { ...entry, text, start, end } : entry)); setCaptionIndex(index); }} onJump={() => jumpToCaption(item.start)} onRemove={() => { setCaptionDrafts((drafts) => { const next = { ...drafts }; delete next[item.id]; return next; }); setCaptions((items) => items.filter((_, i) => i !== index)); setCaptionIndex((current) => Math.max(0, current > index ? current - 1 : current === index ? 0 : current)); }} />)}</ol>}
              {caption && <>
              <label>Text style preset<select value={caption.preset} onChange={(event) => setCaptionPreset(event.target.value as Caption["preset"])}><option value="custom">Custom</option><option value="white-outline">White + black outline</option><option value="yellow-outline">Yellow + black outline</option><option value="black-box">Black box + white text</option><option value="shake-pop">Shake / Pop</option></select></label>
              <label>Font Weight (စာလုံးအထူ/အပါး)<select value={caption.fontWeight} onChange={(event) => {
                const weight = Number(event.target.value);
                if (weight === 400 || weight === 600 || weight === 700) updateCaption({ fontWeight: weight, preset: "custom" });
              }}><option value={400}>Regular (အပါး)</option><option value={600}>Semi-Bold (အလယ်အလတ်)</option><option value={700}>Bold (အထူ - ထင်ရှားစေရန်)</option></select></label>
              <div className="editor-field-grid"><label>Text color<input type="color" value={caption.color} onChange={(event) => updateCaption({ color: event.target.value, preset: "custom" })} /></label><label>Size <strong>{caption.size}</strong><input type="range" min="16" max="120" value={caption.size} onChange={(event) => updateCaption({ size: Number(event.target.value), preset: "custom" })} /></label><label>Text width <strong>{caption.width}%</strong><input type="range" min="30" max="98" value={caption.width} onChange={(event) => updateCaption({ width: Number(event.target.value), preset: "custom" })} /></label><label>Horizontal <strong>{caption.x}%</strong><input type="range" min="0" max="100" value={caption.x} onChange={(event) => updateCaption({ x: Number(event.target.value), preset: "custom" })} /></label><label>Vertical <strong>{caption.y}%</strong><input type="range" min="0" max="100" value={caption.y} onChange={(event) => updateCaption({ y: Number(event.target.value), preset: "custom" })} /></label></div>
              <div className="editor-style-options"><label className="editor-checkbox"><input type="checkbox" checked={caption.outline} onChange={(event) => updateCaption({ outline: event.target.checked, preset: "custom" })} /> Outline / stroke</label>{caption.outline && <><label>Outline color<input type="color" value={caption.outlineColor} onChange={(event) => updateCaption({ outlineColor: event.target.value, preset: "custom" })} /></label><label>Outline width <strong>{caption.outlineWidth}px</strong><input type="range" min="1" max="10" value={caption.outlineWidth} onChange={(event) => updateCaption({ outlineWidth: Number(event.target.value), preset: "custom" })} /></label></>}</div>
              {caption.outline && <p className="editor-hint">စာလုံးအတွင်းအရောင် ထင်ရှားစေရန် outline ကို စာလုံးအရွယ်နှင့်အညီ အလိုအလျောက် လျှော့ပေးပါမည်။</p>}
              <div className="editor-style-options"><label className="editor-checkbox"><input type="checkbox" checked={caption.shadow} onChange={(event) => updateCaption({ shadow: event.target.checked, preset: "custom" })} /> Drop shadow</label><label className="editor-checkbox"><input type="checkbox" checked={caption.background} onChange={(event) => updateCaption({ background: event.target.checked, preset: "custom" })} /> Text background box</label>{caption.background && <><label>Box color<input type="color" value={caption.backgroundColor} onChange={(event) => updateCaption({ backgroundColor: event.target.value, preset: "custom" })} /></label><label>Box opacity <strong>{caption.backgroundOpacity}%</strong><input type="range" min="10" max="100" value={caption.backgroundOpacity} onChange={(event) => updateCaption({ backgroundOpacity: Number(event.target.value), preset: "custom" })} /></label></>}</div></>}
              {caption && captions.length >= 2 && <button className="editor-primary" type="button" onClick={() => {
                setCaptions((items) => applyCaptionStyle(items, caption));
                setMessage("✅ စာတန်းအားလုံးသို့ ပုံစံတူ တစ်ခါတည်း အသုံးချပြီးပါပြီ!");
              }}>✨ Apply Style to All Subtitles (စာတန်းအားလုံးသို့ တစ်ခါတည်း အသုံးချမည်)</button>}
              <label className="editor-upload"><Upload size={15} /> Import font (.ttf / .otf)<input type="file" accept=".ttf,.otf" onChange={(event) => void importFont(event.target.files?.[0])} /></label>{font && <small>{font.name}</small>}
            </div>}
            {tool === "audio" && <div className="editor-fields">
              <p>ဂီတ သို့မဟုတ် အသံဖိုင်ထည့်ပါ၊ microphone မှ အသံသွင်းပါ၊ video မှ MP3 ခွဲထုတ်ပါ။</p>
              <strong>Main Voiceover / Audio</strong>
              <label className="editor-upload"><Upload size={15} /> Choose audio (Voiceover)<input type="file" accept="audio/*" disabled={captionBusy} onChange={(event) => { const file = event.target.files?.[0]; if (file) setVoice(file); event.target.value = ""; }} /></label>
              <div className="editor-actions"><button type="button" className="editor-secondary" disabled={busy || recordingPending || captionBusy} onClick={() => void recordVoice()}><Mic size={16} /> {recording ? "Stop recording" : "Record voiceover"}</button>{voice && <button type="button" className="editor-secondary" disabled={captionBusy} onClick={() => setVoice(null)}>Remove voiceover</button>}
                <button type="button" className="editor-secondary" disabled={!currentClip || !!currentClip.photo || busy} onClick={() => void render(true)}><Download size={16} /> Extract MP3</button></div>
              {voice && <small>{voice instanceof File ? voice.name : "Voice recording ready"}</small>}
              <label>Voice Volume ({Math.round(voiceVolume * 100)}%)<input type="range" min="0" max="150" value={Math.round(voiceVolume * 100)} onChange={(event) => setVoiceVolume(Number(event.target.value) / 100)} /></label>
              <strong>Background Music (နောက်ခံတေးဂီတ)</strong>
              <label className="editor-upload"><Music size={15} /> + Add Background Music<input type="file" accept="audio/*" onChange={(event) => { const file = event.target.files?.[0]; if (file) setMusic(file); event.target.value = ""; }} /></label>{music && <div>{music.name} <button type="button" onClick={() => setMusic(null)}>Remove</button></div>}
              <label>Background Music Volume ({Math.round(musicVolume * 100)}%)<input type="range" min="0" max="100" value={Math.round(musicVolume * 100)} onChange={(event) => setMusicVolume(Number(event.target.value) / 100)} /></label>
              <p className="editor-hint">Background music သည် video အဆုံးအထိ ထပ်ဖွင့်ပါမည်။ Voiceover နှင့် မူရင်း video အသံကိုလည်း ရောပေးပါမည်။</p>
            </div>}
            {tool === "export" && <div className="editor-fields">
              <p>အရောင်နှင့် output အရွယ်အစားရွေးပြီး ဒီစက်ပေါ်မှာပဲ MP4 ထုတ်ပါ။</p>
              <WatermarkControls logo={logo} loading={logoLoading} onFile={(file) => void selectLogo(file)} onUpdate={(update) => { if (logo) saveLogo({ ...logo, ...update }); }} onRemove={() => saveLogo(null)} />
              <div className="editor-field-grid"><label>Brightness <strong>{brightness}%</strong><input type="range" min="50" max="150" value={brightness} onChange={(event) => setBrightness(Number(event.target.value))} /></label><label>Contrast <strong>{contrast}%</strong><input type="range" min="50" max="150" value={contrast} onChange={(event) => setContrast(Number(event.target.value))} /></label><label>Saturation <strong>{saturation}%</strong><input type="range" min="0" max="200" value={saturation} onChange={(event) => setSaturation(Number(event.target.value))} /></label>
                <label>Filter<select value={filter} onChange={(event) => setFilter(event.target.value as Filter)}><option value="none">Original</option><option value="warm">Warm</option><option value="cool">Cool</option><option value="mono">Mono</option><option value="vivid">Vivid</option></select></label>
                <label>Aspect ratio<select value={ratio} onChange={(event) => setRatio(event.target.value as Ratio)}><option value="16:9">16:9</option><option value="9:16">9:16</option><option value="1:1">1:1</option><option value="4:5">4:5</option></select></label>
                <label>Resolution<select value={resolution} onChange={(event) => setResolution(event.target.value as Resolution)}><option>720p</option><option>1080p</option><option>4K</option></select></label>
                <label>FPS<select value={fps} onChange={(event) => setFps(Number(event.target.value) as 30 | 60)}><option value={30}>30 fps</option><option value={60}>60 fps</option></select></label></div>
              <p className="editor-hint">4K နှင့် ဖိုင်ကြီးများသည် ဖုန်းပေါ်တွင် အချိန်ကြာပြီး memory မလုံလောက်နိုင်ပါ။ ပထမဆုံး 720p ဖြင့် စမ်းပါ။ ဖုန်းပေါ်တွင် browser သို့မဟုတ် OS က background export ကို ရပ်ဆိုင်းနိုင်သဖြင့် app ကို ဖွင့်ထားပါ။</p>
              <button type="button" className="editor-primary" disabled={!currentClip || busy || recording || logoLoading} onClick={() => void render()}><Download size={16} /> {busy ? "Exporting…" : "Export offline MP4"}</button>
            </div>}
            </fieldset>
            {tool === "export" && (exportProgress !== null || (savedExport && exportStored)) && <div className="editor-export-progress">
              {exportMode && <span>{exportMode}</span>}
              <span role="status">{exportProgress === 100 || (exportProgress === null && savedExport && exportStored)
                ? "100% Export ပြီးပါပြီ! ဖိုင်သိမ်းရန် နှိပ်ပါ"
                : busy && exportJob.current ? `Exporting... ${exportProgress}%` : `Export stopped ${exportProgress}%`}</span>
              {exportProgress !== null && <div className="editor-export-progress-row">
                <progress aria-label="Export progress" max={100} value={exportProgress} />
                {busy && exportJob.current && exportProgress < 100 && <button type="button" className="editor-secondary" onClick={cancelExport}>Cancel Export</button>}
              </div>}
              {savedExport && (exportProgress === 100 || (exportProgress === null && exportStored)) && <button type="button" className="editor-primary" disabled={savingVideo} onClick={() => void saveVideo(savedExport)}><Download size={16} /> {savingVideo ? "Saving..." : "100% Export ပြီးပါပြီ! ဖိုင်သိမ်းရန် နှိပ်ပါ"}</button>}
            </div>}
            {message && <p className="editor-message" role="status">{message}</p>}
          </section>
        </div>
      </div>
    </main>
  );
}
