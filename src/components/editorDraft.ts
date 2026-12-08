export type PhotoFraming = "blur" | "fill" | "fit";
export type PhotoSettings = { duration: number; zoom: boolean; framing: PhotoFraming; positionX: number; positionY: number };
export type Clip = { id: string; sourceId?: string; file: File; start: number; end: number | null; rangeStart?: number; rangeEnd?: number | null; photo?: PhotoSettings; imageDataUrl?: string };
export type ClipState = { clips: Clip[]; selected: number };

export function validPhotoDuration(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 1 && value <= 120;
}

export function createProjectClip(file: File, id: string): Clip {
  const isImage = file.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp|avif|heic|heif)$/i.test(file.name);
  return isImage
    ? { id, sourceId: id, file, start: 0, end: 5, rangeStart: 0, rangeEnd: 5, photo: { duration: 5, zoom: false, framing: "blur", positionX: 35, positionY: 35 } }
    : { id, sourceId: id, file, start: 0, end: null, rangeStart: 0, rangeEnd: null };
}

export function replaceProjectClip(state: ClipState, id: string | undefined, file: File, newId: string): ClipState | null {
  const replacement = createProjectClip(file, newId);
  if (!id && state.clips.length === 0) return { clips: [replacement], selected: 0 };
  const index = state.clips.findIndex((clip) => clip.id === id);
  if (index < 0) return null;
  return { clips: state.clips.map((clip, i) => i === index ? replacement : clip), selected: state.selected };
}

export function moveProjectClip(state: ClipState, from: number, to: number): ClipState | null {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from >= state.clips.length ||
    to < 0 || to >= state.clips.length || from === to) return null;
  const clips = [...state.clips];
  const [clip] = clips.splice(from, 1);
  clips.splice(to, 0, clip);
  return { clips, selected: clips.findIndex((item) => item.id === state.clips[state.selected].id) };
}

export type CaptionPreset = "custom" | "white-outline" | "yellow-outline" | "black-box" | "shake-pop";
export type CaptionWeight = 400 | 600 | 700;
export type Caption = {
  id: string; text: string; start: number; end: number; size: number; color: string; x: number; y: number;
  fontWeight: CaptionWeight;
  width: number; outline: boolean; outlineColor: string; outlineWidth: number; shadow: boolean;
  background: boolean; backgroundColor: string; backgroundOpacity: number; preset: CaptionPreset;
};
export type Ratio = "16:9" | "9:16" | "1:1" | "4:5";
export type Resolution = "720p" | "1080p" | "4K";
export type Filter = "none" | "warm" | "cool" | "mono" | "vivid";

export type EditorProject = {
  clips: Clip[];
  selected: number;
  speed: number;
  captions: Caption[];
  captionIndex: number;
  font: File | null;
  music: File | null;
  voice: Blob | null;
  musicVolume: number;
  voiceVolume: number;
  ratio: Ratio;
  resolution: Resolution;
  fps: 30 | 60;
  brightness: number;
  contrast: number;
  saturation: number;
  filter: Filter;
};

type FileInfo = { name: string; type: string; lastModified: number };
type StoredProject = Omit<EditorProject, "clips" | "captions" | "font" | "music" | "voice"> & {
  version: 1;
  clips: (Omit<Clip, "file"> & { file: FileInfo })[];
  captions: (Omit<Caption, "fontWeight"> & { fontWeight?: CaptionWeight })[];
  font: FileInfo | null;
  music: FileInfo | null;
  voice: boolean;
};

function validStoredProject(value: unknown): value is StoredProject {
  if (!value || typeof value !== "object") return false;
  const project = value as Record<string, unknown>;
  const number = (item: unknown) => typeof item === "number" && Number.isFinite(item);
  const info = (item: unknown) => {
    if (!item || typeof item !== "object") return false;
    const file = item as Record<string, unknown>;
    return typeof file.name === "string" && typeof file.type === "string" && number(file.lastModified);
  };
  if (project.version !== 1 || !Array.isArray(project.clips) || !Array.isArray(project.captions)) return false;
  const clips = project.clips as unknown[];
  const captions = project.captions as unknown[];
  const ids = new Set<string>();
  const validClips = clips.every((item) => {
    if (!item || typeof item !== "object") return false;
    const clip = item as Record<string, unknown>;
    if (typeof clip.id !== "string" || ids.has(clip.id) || !info(clip.file) || !number(clip.start) || (clip.end !== null && !number(clip.end))) return false;
    if (clip.sourceId !== undefined && typeof clip.sourceId !== "string") return false;
    if (clip.rangeStart !== undefined && !number(clip.rangeStart)) return false;
    if (clip.rangeEnd !== undefined && clip.rangeEnd !== null && !number(clip.rangeEnd)) return false;
    if (clip.photo !== undefined) {
      if (!clip.photo || typeof clip.photo !== "object") return false;
      const photo = clip.photo as Record<string, unknown>;
      if (!validPhotoDuration(photo.duration) || typeof photo.zoom !== "boolean" ||
        (photo.framing !== undefined && !["blur", "fill", "fit"].includes(String(photo.framing))) ||
        [photo.positionX, photo.positionY].some((value) => value !== undefined && (!number(value) || (value as number) < 0 || (value as number) > 100)) ||
        clip.start !== 0 || clip.end !== photo.duration) return false;
    }
    ids.add(clip.id);
    return true;
  });
  const validCaptions = captions.every((item) => {
    if (!item || typeof item !== "object") return false;
    const caption = item as Record<string, unknown>;
    const preset = caption.preset;
    return typeof caption.id === "string" && typeof caption.text === "string" && typeof caption.color === "string" &&
      [caption.start, caption.end, caption.size, caption.x, caption.y].every(number) &&
      (caption.fontWeight === undefined || caption.fontWeight === 400 || caption.fontWeight === 600 || caption.fontWeight === 700) &&
      (caption.width === undefined || number(caption.width)) &&
      (caption.outline === undefined || typeof caption.outline === "boolean") &&
      (caption.outlineColor === undefined || typeof caption.outlineColor === "string") &&
      (caption.outlineWidth === undefined || number(caption.outlineWidth)) &&
      (caption.shadow === undefined || typeof caption.shadow === "boolean") &&
      (caption.background === undefined || typeof caption.background === "boolean") &&
      (caption.backgroundColor === undefined || typeof caption.backgroundColor === "string") &&
      (caption.backgroundOpacity === undefined || number(caption.backgroundOpacity)) &&
      (preset === undefined || ["custom", "white-outline", "yellow-outline", "black-box", "shake-pop"].includes(String(preset)));
  });
  const selected = project.selected;
  const captionIndex = project.captionIndex;
  return validClips && validCaptions &&
    typeof selected === "number" && Number.isInteger(selected) && selected >= 0 && selected < Math.max(1, clips.length) &&
    typeof captionIndex === "number" && Number.isInteger(captionIndex) && captionIndex >= 0 && captionIndex < Math.max(1, captions.length) &&
    number(project.speed) && [project.brightness, project.contrast, project.saturation].every(number) &&
    (project.musicVolume === undefined || (number(project.musicVolume) && (project.musicVolume as number) >= 0 && (project.musicVolume as number) <= 1)) &&
    (project.voiceVolume === undefined || (number(project.voiceVolume) && (project.voiceVolume as number) >= 0 && (project.voiceVolume as number) <= 1.5)) &&
    ["16:9", "9:16", "1:1", "4:5"].includes(String(project.ratio)) &&
    ["720p", "1080p", "4K"].includes(String(project.resolution)) &&
    (project.fps === 30 || project.fps === 60) &&
    ["none", "warm", "cool", "mono", "vivid"].includes(String(project.filter)) &&
    (project.font === null || info(project.font)) && (project.music === null || info(project.music)) && typeof project.voice === "boolean";
}

const fileInfo = (file: File): FileInfo => ({ name: file.name, type: file.type, lastModified: file.lastModified });
export const mediaFor = (project: EditorProject) => {
  const media = new Map<string, Blob>();
  for (const clip of project.clips) media.set(`clip:${clip.sourceId ?? clip.id}`, clip.file);
  if (project.font) media.set("font", project.font);
  if (project.music) media.set("music", project.music);
  if (project.voice) media.set("voice", project.voice);
  return media;
};

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("recapkit-offline", 2);
    let blocked = false;
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains("files")) request.result.createObjectStore("files");
      if (!request.result.objectStoreNames.contains("project-media")) request.result.createObjectStore("project-media");
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      if (blocked) request.result.close();
      else resolve(request.result);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => { blocked = true; reject(new Error("Close other ClipNest tabs before opening the draft.")); };
  });
}

function requestValue<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("Draft transaction aborted."));
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadDraft(): Promise<EditorProject | File | null> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(["files", "project-media"], "readonly");
    const files = tx.objectStore("files");
    const [stored, legacy] = await Promise.all([
      requestValue(files.get("project-v1")) as Promise<unknown>,
      requestValue(files.get("source-video")) as Promise<Blob | undefined>,
    ]);
    if (stored === undefined) {
      if (!legacy) return null;
      if (!(legacy instanceof Blob)) throw new Error("Invalid saved video.");
      return legacy instanceof File ? legacy : new File([legacy], "restored-video.mp4", { type: legacy.type });
    }
    if (!validStoredProject(stored)) throw new Error("Unsupported or damaged project draft.");
    const media = tx.objectStore("project-media");
    const keys = [...new Set([...stored.clips.map((clip) => `clip:${clip.sourceId ?? clip.id}`), ...(stored.font ? ["font"] : []), ...(stored.music ? ["music"] : []), ...(stored.voice ? ["voice"] : [])])];
    const values = await Promise.all(keys.map((key) => requestValue(media.get(key)) as Promise<Blob | undefined>));
    const blobs = new Map(keys.map((key, index) => [key, values[index]]));
    const requireBlob = (key: string) => {
      const blob = blobs.get(key);
      if (!(blob instanceof Blob)) throw new Error(`Missing draft media: ${key}`);
      return blob;
    };
    const restoreFile = (key: string, info: FileInfo) => new File([requireBlob(key)], info.name, { type: info.type, lastModified: info.lastModified });
    return {
      ...stored,
      clips: stored.clips.map((clip) => ({
        ...clip, sourceId: clip.sourceId ?? clip.id, rangeStart: clip.rangeStart ?? 0,
        rangeEnd: clip.rangeEnd ?? null, file: restoreFile(`clip:${clip.sourceId ?? clip.id}`, clip.file),
        photo: clip.photo ? { ...clip.photo, framing: clip.photo.framing ?? "fill", positionX: clip.photo.positionX ?? 50, positionY: clip.photo.positionY ?? 50 } : undefined,
      })),
      captions: stored.captions.map((item) => ({
        id: item.id, text: item.text, start: item.start, end: item.end, size: item.size, fontWeight: item.fontWeight ?? 400, color: item.color, x: item.x, y: item.y,
        width: item.width ?? 90, outline: item.outline ?? true, outlineColor: item.outlineColor ?? "#000000",
        outlineWidth: item.outlineWidth ?? 3, shadow: item.shadow ?? true, background: item.background ?? false,
        backgroundColor: item.backgroundColor ?? "#000000", backgroundOpacity: item.backgroundOpacity ?? 70,
        preset: item.preset ?? "white-outline",
      })),
      font: stored.font ? restoreFile("font", stored.font) : null,
      music: stored.music ? restoreFile("music", stored.music) : null,
      voice: stored.voice ? requireBlob("voice") : null,
      musicVolume: stored.musicVolume ?? (stored.music ? 1 : 0.17),
      voiceVolume: stored.voiceVolume ?? 1,
    };
  } finally { db.close(); }
}

export async function saveDraft(project: EditorProject, previous: Map<string, Blob>): Promise<Map<string, Blob>> {
  const db = await openDatabase();
  try {
    const next = mediaFor(project);
    const stored: StoredProject = {
      ...project, version: 1,
      clips: project.clips.map((clip) => {
        const storedClip = { ...clip, file: fileInfo(clip.file) };
        delete storedClip.imageDataUrl;
        return storedClip;
      }),
      font: project.font ? fileInfo(project.font) : null,
      music: project.music ? fileInfo(project.music) : null,
      voice: !!project.voice,
    };
    const tx = db.transaction(["files", "project-media"], "readwrite");
    const done = transactionDone(tx);
    const media = tx.objectStore("project-media");
    for (const [key, blob] of next) if (previous.get(key) !== blob) media.put(blob, key);
    for (const key of previous.keys()) if (!next.has(key)) media.delete(key);
    tx.objectStore("files").put(stored, "project-v1");
    tx.objectStore("files").delete("source-video");
    await done;
    return next;
  } finally { db.close(); }
}

export async function clearDraft(): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(["files", "project-media"], "readwrite");
    const done = transactionDone(tx);
    tx.objectStore("files").delete("project-v1");
    tx.objectStore("files").delete("source-video");
    tx.objectStore("project-media").clear();
    await done;
  } finally { db.close(); }
}

export async function loadExport(): Promise<Blob | null> {
  const db = await openDatabase();
  try {
    const value: unknown = await requestValue(db.transaction("files", "readonly").objectStore("files").get("latest-export"));
    if (value === undefined) return null;
    if (!(value instanceof Blob) || !value.size) throw new Error("Saved export is invalid.");
    return value;
  } finally { db.close(); }
}

export async function saveExport(blob: Blob, signal: AbortSignal): Promise<void> {
  const db = await openDatabase();
  try {
    if (signal.aborted) throw new DOMException("Export cancelled.", "AbortError");
    const tx = db.transaction("files", "readwrite");
    const done = transactionDone(tx);
    const abort = () => tx.abort();
    signal.addEventListener("abort", abort, { once: true });
    try {
      tx.objectStore("files").put(blob, "latest-export");
      await done;
    } finally { signal.removeEventListener("abort", abort); }
  } finally { db.close(); }
}

export async function clearExport(): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction("files", "readwrite");
    const done = transactionDone(tx);
    tx.objectStore("files").delete("latest-export");
    await done;
  } finally { db.close(); }
}
