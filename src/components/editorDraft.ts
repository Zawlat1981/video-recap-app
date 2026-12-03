export type Clip = { id: string; file: File; start: number; end: number | null };
export type Caption = { id: string; text: string; start: number; end: number; size: number; color: string; x: number; y: number };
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
  ratio: Ratio;
  resolution: Resolution;
  fps: 30 | 60;
  brightness: number;
  contrast: number;
  saturation: number;
  filter: Filter;
};

type FileInfo = { name: string; type: string; lastModified: number };
type StoredProject = Omit<EditorProject, "clips" | "font" | "music" | "voice"> & {
  version: 1;
  clips: (Omit<Clip, "file"> & { file: FileInfo })[];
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
    ids.add(clip.id);
    return true;
  });
  const validCaptions = captions.every((item) => {
    if (!item || typeof item !== "object") return false;
    const caption = item as Record<string, unknown>;
    return typeof caption.id === "string" && typeof caption.text === "string" && typeof caption.color === "string" &&
      [caption.start, caption.end, caption.size, caption.x, caption.y].every(number);
  });
  const selected = project.selected;
  const captionIndex = project.captionIndex;
  return validClips && validCaptions &&
    typeof selected === "number" && Number.isInteger(selected) && selected >= 0 && selected < Math.max(1, clips.length) &&
    typeof captionIndex === "number" && Number.isInteger(captionIndex) && captionIndex >= 0 && captionIndex < Math.max(1, captions.length) &&
    number(project.speed) && [project.brightness, project.contrast, project.saturation].every(number) &&
    ["16:9", "9:16", "1:1", "4:5"].includes(String(project.ratio)) &&
    ["720p", "1080p", "4K"].includes(String(project.resolution)) &&
    (project.fps === 30 || project.fps === 60) &&
    ["none", "warm", "cool", "mono", "vivid"].includes(String(project.filter)) &&
    (project.font === null || info(project.font)) && (project.music === null || info(project.music)) && typeof project.voice === "boolean";
}

const fileInfo = (file: File): FileInfo => ({ name: file.name, type: file.type, lastModified: file.lastModified });
const mediaFor = (project: EditorProject) => {
  const media = new Map<string, Blob>();
  for (const clip of project.clips) media.set(`clip:${clip.id}`, clip.file);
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
    request.onblocked = () => { blocked = true; reject(new Error("Close other RecapKit tabs before opening the draft.")); };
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
    const keys = [...stored.clips.map((clip) => `clip:${clip.id}`), ...(stored.font ? ["font"] : []), ...(stored.music ? ["music"] : []), ...(stored.voice ? ["voice"] : [])];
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
      clips: stored.clips.map((clip) => ({ ...clip, file: restoreFile(`clip:${clip.id}`, clip.file) })),
      font: stored.font ? restoreFile("font", stored.font) : null,
      music: stored.music ? restoreFile("music", stored.music) : null,
      voice: stored.voice ? requireBlob("voice") : null,
    };
  } finally { db.close(); }
}

export async function saveDraft(project: EditorProject, previous: Map<string, Blob>): Promise<Map<string, Blob>> {
  const db = await openDatabase();
  try {
    const next = mediaFor(project);
    const stored: StoredProject = {
      ...project, version: 1,
      clips: project.clips.map((clip) => ({ ...clip, file: fileInfo(clip.file) })),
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

export { mediaFor };
