"use client";

import { useEffect, useRef, useState } from "react";
import { FFmpeg } from "@ffmpeg/ffmpeg";
import type { FFFSType } from "@ffmpeg/ffmpeg";
import { fetchFile } from "@ffmpeg/util";
import { Clapperboard, Download, Film, Mic, Music, Plus, Scissors, Settings2, Type, Upload, X, ChevronDown, ChevronUp } from "lucide-react";
import { clearDraft, loadDraft, mediaFor, saveDraft } from "./editorDraft";
import type { Caption, Clip, EditorProject, Filter, Ratio, Resolution } from "./editorDraft";

type Tool = "cut" | "merge" | "text" | "audio" | "export";
type Probe = { format?: { duration?: string }; streams?: { codec_type?: string }[] };

function newCaption(): Caption {
  return { id: crypto.randomUUID(), text: "", start: 0, end: 3, size: 48, color: "#ffffff", x: 50, y: 80 };
}

const tools = [
  { id: "cut", name: "Cut & Trim", icon: Scissors },
  { id: "merge", name: "Merge Clips", icon: Film },
  { id: "text", name: "Text & Fonts", icon: Type },
  { id: "audio", name: "Audio & Voice", icon: Music },
  { id: "export", name: "Adjust & Export", icon: Settings2 },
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
  const [clips, setClips] = useState<Clip[]>([]);
  const [selected, setSelected] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [captions, setCaptions] = useState<Caption[]>([]);
  const [captionIndex, setCaptionIndex] = useState(0);
  const [font, setFont] = useState<File | null>(null);
  const [fontFamily, setFontFamily] = useState("Noto Sans Myanmar");
  const [music, setMusic] = useState<File | null>(null);
  const [voice, setVoice] = useState<Blob | null>(null);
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
  const [previewUrl, setPreviewUrl] = useState("");
  const [time, setTime] = useState(0);
  const [draftState, setDraftState] = useState<"loading" | "ready" | "error" | "clearing">("loading");
  const [saveStatus, setSaveStatus] = useState("");
  const recorder = useRef<MediaRecorder | null>(null);
  const draftWrite = useRef<Promise<void>>(Promise.resolve());
  const savedMedia = useRef(new Map<string, Blob>());
  const draftGeneration = useRef(0);
  const skipSave = useRef(false);
  const importedFace = useRef<FontFace | null>(null);
  const fontRequest = useRef(0);
  const currentClip = clips[selected];
  const start = currentClip?.start ?? 0;
  const end = currentClip?.end ?? 0;
  const caption = captions[captionIndex];

  function updateTrim(update: Partial<Pick<Clip, "start" | "end">>) {
    setClips((items) => items.map((item, index) => index === selected ? { ...item, ...update } : item));
  }

  function updateCaption(update: Partial<Caption>) {
    setCaptions((existing) => existing.map((item, index) => index === captionIndex ? { ...item, ...update } : item));
  }

  useEffect(() => {
    let active = true;
    loadDraft().then(async (project) => {
      if (!active) return;
      if (project instanceof File) {
        setClips([{ id: crypto.randomUUID(), file: project, start: 0, end: null }]);
      } else if (project) {
        savedMedia.current = mediaFor(project);
        setClips(project.clips); setSelected(project.selected); setSpeed(project.speed);
        setCaptions(project.captions); setCaptionIndex(project.captionIndex);
        setFont(project.font); setMusic(project.music); setVoice(project.voice);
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
    const project: EditorProject = { clips, selected, speed, captions, captionIndex, font, music, voice, ratio, resolution, fps, brightness, contrast, saturation, filter };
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
  }, [draftState, clips, selected, speed, captions, captionIndex, font, music, voice, ratio, resolution, fps, brightness, contrast, saturation, filter]);

  useEffect(() => {
    if (!currentClip?.file) return;
    const url = URL.createObjectURL(currentClip.file);
    const timer = window.setTimeout(() => { setPreviewUrl(url); setDuration(0); setTime(0); }, 0);
    return () => { window.clearTimeout(timer); URL.revokeObjectURL(url); };
  }, [currentClip?.id, currentClip?.file]);

  useEffect(() => () => {
    if (recorder.current?.state === "recording") recorder.current.stop();
  }, []);

  function addClips(files: FileList | null, replace: boolean) {
    if (!files?.length) return;
    const next = Array.from(files).map((file) => ({ id: crypto.randomUUID(), file, start: 0, end: null }));
    setClips((existing) => replace ? next : [...existing, ...next]);
    if (replace) {
      setSelected(0);
    }
    setMessage("");
  }

  function moveClip(index: number, direction: number) {
    const target = index + direction;
    if (target < 0 || target >= clips.length) return;
    const next = [...clips];
    [next[index], next[target]] = [next[target], next[index]];
    setClips(next);
    setSelected(selected === index ? target : selected === target ? index : selected);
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
      setClips([]); setSelected(0); setDuration(0); setSpeed(1);
      setCaptions([]); setCaptionIndex(0); setFont(null); setFontFamily("Noto Sans Myanmar");
      setMusic(null); setVoice(null); setRatio("16:9"); setResolution("720p"); setFps(30);
      setBrightness(100); setContrast(100); setSaturation(100); setFilter("none"); setTool("cut");
      setPreviewUrl(""); setTime(0); setMessage("");
      skipSave.current = true;
      setSaveStatus("Draft ဖျက်ပြီး project အသစ် စတင်ပါပြီ။");
      setDraftState("ready");
    } catch (error) {
      setSaveStatus(`Draft ဖျက်မရပါ။ ${error instanceof Error ? error.message : ""}`);
      setDraftState(previousState === "error" ? "error" : "ready");
    }
  }

  async function render(extractAudio = false) {
    if (!clips.length || busy) return;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end > duration) {
      setMessage("Trim start/end ကို video ကြာချိန်အတွင်း မှန်ကန်စွာ ရွေးပါ။");
      return;
    }
    setBusy(true);
    setMessage("Offline engine ကို ဖွင့်နေပါတယ်…");
    const ffmpeg = new FFmpeg();
    let lastError = "";
    ffmpeg.on("log", ({ message: log }) => { if (/error|invalid|failed/i.test(log)) lastError = log; });
    try {
      await ffmpeg.load({
        classWorkerURL: new URL("/ffmpeg/ffmpeg-worker.js", location.origin).href,
        coreURL: new URL("/ffmpeg/ffmpeg-core-esm.js", location.origin).href,
        wasmURL: new URL("/ffmpeg/ffmpeg-core.wasm", location.origin).href,
      });
      const selectedClips = extractAudio ? [currentClip] : clips;
      const inputs = selectedClips.map((clip, i) => ({ name: `clip${i}`, data: clip.file }));
      if (!extractAudio && music) inputs.push({ name: "music", data: music });
      if (!extractAudio && voice) inputs.push({ name: "voice", data: new File([voice], "voice", { type: voice.type }) });
      await ffmpeg.createDir("/inputs");
      await ffmpeg.mount("WORKERFS" as FFFSType, { blobs: inputs }, "/inputs");
      const infos: { duration: number; audio: boolean }[] = [];
      for (let i = 0; i < selectedClips.length; i++) {
        setMessage(`Video ${i + 1}/${selectedClips.length} ကို ပြင်ဆင်နေပါတယ်…`);
        infos.push(await probe(ffmpeg, `/inputs/clip${i}`, i));
      }
      if (extractAudio) {
        if (!infos[0].audio) throw new Error("ဒီ video ထဲမှာ အသံမပါပါ။");
        await checkExec(ffmpeg, ["-i", "/inputs/clip0", "-vn", "-c:a", "libmp3lame", "-b:a", "192k", "audio.mp3"]);
        const data = await ffmpeg.readFile("audio.mp3");
        if (typeof data === "string") throw new Error("Audio output is invalid.");
        download(new Blob([new Uint8Array(data)], { type: "audio/mpeg" }), "recapkit-audio.mp3");
      } else {
        const [width, height] = dimensions(ratio, resolution);
        const args: string[] = [];
        selectedClips.forEach((_, i) => args.push("-i", `/inputs/clip${i}`));
        let nextInput = selectedClips.length;
        const musicIndex = music ? nextInput++ : -1;
        const voiceIndex = voice ? nextInput++ : -1;
        if (music) args.push("-i", "/inputs/music");
        if (voice) args.push("-i", "/inputs/voice");

        const filters: string[] = [];
        const labels: string[] = [];
        infos.forEach((info, i) => {
          const from = selectedClips[i].start;
          const to = Math.min(selectedClips[i].end ?? info.duration, info.duration);
          const length = to - from;
          if (from < 0 || !Number.isFinite(from) || !Number.isFinite(to) || length <= 0) throw new Error(`Clip ${i + 1} has an invalid trim range.`);
          filters.push(`[${i}:v]trim=start=${from}:end=${to},setpts=PTS-STARTPTS,scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,fps=${fps},format=yuv420p[v${i}]`);
          if (info.audio) filters.push(`[${i}:a]atrim=start=${from}:end=${to},asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=duration=${length}[a${i}]`);
          else filters.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${length}[a${i}]`);
          labels.push(`[v${i}][a${i}]`);
        });
        filters.push(`${labels.join("")}concat=n=${infos.length}:v=1:a=1[joinedv][joineda]`);
        const filterOptions = filter === "mono" ? ",hue=s=0" : filter === "vivid" ? ",eq=contrast=1.12:saturation=1.35" : filter === "warm" ? ",colorbalance=rs=.08:bs=-.04" : filter === "cool" ? ",colorbalance=rs=-.04:bs=.08" : "";
        filters.push(`[joinedv]setpts=PTS/${speed},eq=brightness=${(brightness - 100) / 100}:contrast=${contrast / 100}:saturation=${saturation / 100}${filterOptions}[adjusted]`);
        filters.push(`[joineda]atempo=${speed}[baseaudio]`);
        let videoOutput = "[adjusted]";
        for (const [index, item] of captions.entries()) {
          if (!item.text.trim()) continue;
          if (item.end <= item.start) throw new Error("စာတန်း အဆုံးချိန်ကို စတင်ချိန်ထက် ပိုထားပါ။");
          await document.fonts.load(`${item.size}px "${fontFamily}"`, item.text);
          const canvas = document.createElement("canvas");
          canvas.width = width; canvas.height = height;
          const ctx = canvas.getContext("2d");
          if (!ctx) throw new Error("Text rendering မရပါ။");
          ctx.font = `${Math.max(12, Math.round(item.size * height / 720))}px "${fontFamily}"`;
          ctx.textAlign = "center"; ctx.textBaseline = "middle";
          ctx.fillStyle = item.color; ctx.strokeStyle = "#000000"; ctx.lineWidth = Math.max(2, height / 240);
          const lines = item.text.split("\n");
          lines.forEach((line, i) => {
            const y = height * item.y / 100 + (i - (lines.length - 1) / 2) * item.size * height / 720 * 1.4;
            ctx.strokeText(line, width * item.x / 100, y, width * 0.95);
            ctx.fillText(line, width * item.x / 100, y, width * 0.95);
          });
          const image = await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Text image မပြုလုပ်နိုင်ပါ။")), "image/png"));
          const path = `overlay${index}.png`;
          await ffmpeg.writeFile(path, await fetchFile(image));
          args.push("-loop", "1", "-i", path);
          const output = `[textv${index}]`;
          filters.push(`${videoOutput}[${nextInput++}:v]overlay=0:0:shortest=1:enable='between(t,${item.start},${item.end})'${output}`);
          videoOutput = output;
        }
        const extra = [musicIndex, voiceIndex].filter((i) => i >= 0);
        let audioOutput = "[baseaudio]";
        if (extra.length) {
          filters.push(`[baseaudio]${extra.map((i) => `[${i}:a]`).join("")}amix=inputs=${extra.length + 1}:duration=first:dropout_transition=0:normalize=0[outa]`);
          audioOutput = "[outa]";
        }
        args.push("-filter_complex", filters.join(";"), "-map", videoOutput, "-map", audioOutput, "-c:v", "libx264", "-preset", "ultrafast", "-crf", "23", "-threads", "1", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", "output.mp4");
        setMessage("ဖုန်း/ကွန်ပျူတာပေါ်မှာ render လုပ်နေပါတယ်။ အချိန်ယူနိုင်ပါတယ်…");
        await checkExec(ffmpeg, args);
        const data = await ffmpeg.readFile("output.mp4");
        if (typeof data === "string") throw new Error("Video output is invalid.");
        download(new Blob([new Uint8Array(data)], { type: "video/mp4" }), "recapkit-video.mp4");
      }
      setMessage(extractAudio ? "MP3 audio ထုတ်ပြီးပါပြီ။" : "Video export ပြီးပါပြီ။");
    } catch (error) {
      setMessage(`${error instanceof Error ? error.message : "Offline export မအောင်မြင်ပါ။"}${lastError ? ` ${lastError}` : ""}`);
    } finally { ffmpeg.terminate(); setBusy(false); }
  }

  const colorPreview = `brightness(${brightness}%) contrast(${contrast}%) saturate(${saturation}%)${filter === "mono" ? " grayscale(1)" : filter === "warm" ? " sepia(.2)" : filter === "cool" ? " hue-rotate(10deg)" : filter === "vivid" ? " saturate(1.35)" : ""}`;

  if (draftState === "loading" || draftState === "clearing") {
    return <main className="editor-app"><p className="editor-message" role="status">{draftState === "loading" ? "Project draft ပြန်ဖွင့်နေပါတယ်…" : "Draft ဖျက်နေပါတယ်…"}</p></main>;
  }

  return (
    <main className="editor-app">
      <header className="editor-header">
        <div className="editor-brand"><span><Clapperboard size={22} /></span><div><strong>recapkit</strong><small>OFFLINE VIDEO STUDIO</small></div></div>
        <button type="button" className="editor-secondary" disabled={busy || recording || recordingPending} onClick={() => void newProject()}>Clear Draft / New Project</button>
      </header>
      {saveStatus && <p className="editor-draft-status" role="status">{saveStatus}</p>}
      <div className="editor-layout">
        <nav className="editor-nav" aria-label="Editing tools">
          <div className="editor-nav-title">EDITING TOOLS</div>
          {tools.map(({ id, name, icon: Icon }) => (
            <button type="button" className={tool === id ? "active" : ""} key={id} onClick={() => setTool(id)} aria-current={tool === id ? "page" : undefined}>
              <Icon size={20} /><span>{name}</span>
            </button>
          ))}
        </nav>
        <div className="editor-main">
          <section className="editor-preview-card" aria-label="Video preview">
            <div className="editor-section-head"><div><span className="editor-kicker">YOUR WORKSPACE</span><h1>Video preview</h1></div>
              <label className="editor-upload"><Upload size={15} /> {clips.length ? "Change video" : "Choose video"}<input type="file" accept="video/*,.mkv" onChange={(event) => { addClips(event.target.files, true); event.target.value = ""; }} /></label>
            </div>
            <div className="editor-preview">
              {previewUrl && currentClip ? (
                <>
                  <video key={currentClip.id} src={previewUrl} controls playsInline style={{ filter: colorPreview }} onLoadedMetadata={(event) => { const length = event.currentTarget.duration; if (Number.isFinite(length)) { setDuration(length); if (currentClip.end === null) updateTrim({ end: length }); } }} onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)} />
                  {captions.filter((item) => item.text.trim() && time >= item.start && time <= item.end).map((item) => <span key={item.id} className="editor-overlay" style={{ left: `${item.x}%`, top: `${item.y}%`, color: item.color, fontFamily, fontSize: `${Math.min(36, item.size / 1.5)}px` }}>{item.text}</span>)}
                </>
              ) : <div className="editor-empty"><Film size={34} /><strong>သင့် video ကို ရွေးပါ</strong><small>Video ဖိုင်များကို ဒီစက်ပေါ်မှာပဲ တည်းဖြတ်ပါတယ်။</small></div>}
            </div>
            {currentClip && <div className="editor-file">{currentClip.file.name} <span>{duration ? `${duration.toFixed(1)} sec` : ""}</span></div>}
          </section>
          <section className="editor-panel" aria-live="polite">
            <div className="editor-section-head"><div><span className="editor-kicker">EDITING TOOLS</span><h2>{tools.find((item) => item.id === tool)?.name}</h2></div><span className="editor-local">OFFLINE</span></div>
            {tool === "cut" && <div className="editor-fields">
              <p>ရွေးထားသော clip ၏ အစ၊ အဆုံးနှင့် အမြန်နှုန်းကို ပြင်ပါ။</p>
              <div className="editor-field-grid"><label>Start (seconds)<input type="number" min="0" max={duration} step="0.1" value={start} onChange={(event) => updateTrim({ start: Number(event.target.value) })} /></label>
                <label>End (seconds)<input type="number" min="0" max={duration} step="0.1" value={end} onChange={(event) => updateTrim({ end: Number(event.target.value) })} /></label>
                <label>Speed<select value={speed} onChange={(event) => setSpeed(Number(event.target.value))}><option value={0.5}>0.5×</option><option value={1}>1×</option><option value={1.5}>1.5×</option><option value={2}>2×</option></select></label></div>
              <p className="editor-hint">Trim သည် ရွေးထားသော clip အတွက် ဖြစ်ပြီး clip တစ်ခုစီ၏ trim ကို သိမ်းထားပါမည်။ Speed သည် video အားလုံးအတွက် ဖြစ်သည်။</p>
            </div>}
            {tool === "merge" && <div className="editor-fields">
              <p>Video များထည့်ပြီး အပေါ်/အောက် ရွှေ့ကာ အစီအစဉ်ပြောင်းပါ။</p>
              <label className="editor-upload"><Plus size={15} /> Add clips<input type="file" accept="video/*,.mkv" multiple onChange={(event) => { addClips(event.target.files, false); event.target.value = ""; }} /></label>
              <ol className="editor-clip-list">{clips.map((clip, index) => <li key={clip.id}><button className="editor-clip-select" type="button" onClick={() => setSelected(index)} aria-pressed={selected === index}>{index + 1}. {clip.file.name}</button><button type="button" onClick={() => moveClip(index, -1)} disabled={index === 0} aria-label={`Move ${clip.file.name} up`}><ChevronUp size={18} /></button><button type="button" onClick={() => moveClip(index, 1)} disabled={index === clips.length - 1} aria-label={`Move ${clip.file.name} down`}><ChevronDown size={18} /></button><button type="button" onClick={() => { setClips(clips.filter((_, i) => i !== index)); setSelected(Math.max(0, selected > index ? selected - 1 : selected === index ? 0 : selected)); }} aria-label={`Remove ${clip.file.name}`}><X size={18} /></button></li>)}</ol>
              <p className="editor-hint">Export လုပ်ချိန်တွင် clip အားလုံးကို ဤအစီအစဉ်အတိုင်း ဆက်ပါမယ်။</p>
              <p className="editor-hint">Project နှင့် video ဖိုင်အားလုံးကို ဤ browser တွင် auto-save လုပ်ပါမည်။</p>
            </div>}
            {tool === "text" && <div className="editor-fields">
              <p>Unicode မြန်မာစာကို ရိုက်ပြီး ပြသမည့်အချိန်၊ အရောင်၊ အရွယ်နှင့် နေရာကို ရွေးပါ။</p>
              <p className="editor-hint">စာတန်းအချိန်သည် export video အတွက်ဖြစ်သည်။ Clip များဆက်ခြင်း၊ trim သို့မဟုတ် speed ပြောင်းခြင်းရှိပါက preview အချိန်နှင့် ကွာနိုင်ပါသည်။</p>
              <button type="button" className="editor-secondary" onClick={() => { setCaptions((items) => [...items, newCaption()]); setCaptionIndex(captions.length); }}>Add subtitle</button>
              {captions.length > 0 && <ol className="editor-clip-list">{captions.map((item, index) => <li key={item.id}><button className="editor-clip-select" type="button" aria-pressed={captionIndex === index} onClick={() => setCaptionIndex(index)}>{index + 1}. {item.text || "Subtitle"}</button><button type="button" aria-label={`Remove subtitle ${index + 1}`} onClick={() => { setCaptions((items) => items.filter((_, i) => i !== index)); setCaptionIndex((current) => Math.max(0, current > index ? current - 1 : current === index ? 0 : current)); }}><X size={18} /></button></li>)}</ol>}
              {caption && <><label>စာတန်း<textarea value={caption.text} onChange={(event) => updateCaption({ text: event.target.value })} placeholder="မြန်မာစာတန်းကို ဒီမှာရေးပါ" rows={3} /></label>
              <div className="editor-field-grid"><label>Start (seconds)<input type="number" min="0" step="0.1" value={caption.start} onChange={(event) => updateCaption({ start: Number(event.target.value) })} /></label><label>End (seconds)<input type="number" min="0" step="0.1" value={caption.end} onChange={(event) => updateCaption({ end: Number(event.target.value) })} /></label><label>Color<input type="color" value={caption.color} onChange={(event) => updateCaption({ color: event.target.value })} /></label><label>Size <strong>{caption.size}</strong><input type="range" min="18" max="120" value={caption.size} onChange={(event) => updateCaption({ size: Number(event.target.value) })} /></label><label>Horizontal <strong>{caption.x}%</strong><input type="range" min="0" max="100" value={caption.x} onChange={(event) => updateCaption({ x: Number(event.target.value) })} /></label><label>Vertical <strong>{caption.y}%</strong><input type="range" min="0" max="100" value={caption.y} onChange={(event) => updateCaption({ y: Number(event.target.value) })} /></label></div></>}
              <label className="editor-upload"><Upload size={15} /> Import font (.ttf / .otf)<input type="file" accept=".ttf,.otf" onChange={(event) => void importFont(event.target.files?.[0])} /></label>{font && <small>{font.name}</small>}
            </div>}
            {tool === "audio" && <div className="editor-fields">
              <p>ဂီတ သို့မဟုတ် အသံဖိုင်ထည့်ပါ၊ microphone မှ အသံသွင်းပါ၊ video မှ MP3 ခွဲထုတ်ပါ။</p>
              <label className="editor-upload"><Music size={15} /> Choose audio<input type="file" accept="audio/*" onChange={(event) => setMusic(event.target.files?.[0] ?? null)} /></label>{music && <div>{music.name} <button type="button" onClick={() => setMusic(null)}>Remove</button></div>}
              <div className="editor-actions"><button type="button" className="editor-secondary" disabled={busy || recordingPending} onClick={() => void recordVoice()}><Mic size={16} /> {recording ? "Stop recording" : "Record voiceover"}</button>{voice && <button type="button" className="editor-secondary" onClick={() => setVoice(null)}>Remove recording</button>}
                <button type="button" className="editor-secondary" disabled={!currentClip || busy} onClick={() => void render(true)}><Download size={16} /> Extract MP3</button></div>
              {voice && <small>Voice recording ready</small>}
            </div>}
            {tool === "export" && <div className="editor-fields">
              <p>အရောင်နှင့် output အရွယ်အစားရွေးပြီး ဒီစက်ပေါ်မှာပဲ MP4 ထုတ်ပါ။</p>
              <div className="editor-field-grid"><label>Brightness <strong>{brightness}%</strong><input type="range" min="50" max="150" value={brightness} onChange={(event) => setBrightness(Number(event.target.value))} /></label><label>Contrast <strong>{contrast}%</strong><input type="range" min="50" max="150" value={contrast} onChange={(event) => setContrast(Number(event.target.value))} /></label><label>Saturation <strong>{saturation}%</strong><input type="range" min="0" max="200" value={saturation} onChange={(event) => setSaturation(Number(event.target.value))} /></label>
                <label>Filter<select value={filter} onChange={(event) => setFilter(event.target.value as Filter)}><option value="none">Original</option><option value="warm">Warm</option><option value="cool">Cool</option><option value="mono">Mono</option><option value="vivid">Vivid</option></select></label>
                <label>Aspect ratio<select value={ratio} onChange={(event) => setRatio(event.target.value as Ratio)}><option value="16:9">16:9</option><option value="9:16">9:16</option><option value="1:1">1:1</option><option value="4:5">4:5</option></select></label>
                <label>Resolution<select value={resolution} onChange={(event) => setResolution(event.target.value as Resolution)}><option>720p</option><option>1080p</option><option>4K</option></select></label>
                <label>FPS<select value={fps} onChange={(event) => setFps(Number(event.target.value) as 30 | 60)}><option value={30}>30 fps</option><option value={60}>60 fps</option></select></label></div>
              <p className="editor-hint">4K နှင့် ဖိုင်ကြီးများသည် ဖုန်းပေါ်တွင် အချိန်ကြာပြီး memory မလုံလောက်နိုင်ပါ။ ပထမဆုံး 720p ဖြင့် စမ်းပါ။</p>
              <button type="button" className="editor-primary" disabled={!currentClip || busy || recording} onClick={() => void render()}><Download size={16} /> {busy ? "Exporting…" : "Export offline MP4"}</button>
            </div>}
            {message && <p className="editor-message" role="status">{message}</p>}
          </section>
        </div>
      </div>
    </main>
  );
}
