import type { Clip, PhotoSettings } from "./editorDraft";

export function photoVideoFilter(index: number, clip: Clip, width: number, height: number, fps: number): string {
  if (!clip.photo) throw new Error("Photo settings are missing.");
  const { duration, zoom } = clip.photo;
  const motion = zoom
    ? `,zoompan=z='1+0.1*min(on/${duration * fps},1)':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:s=${width}x${height}:fps=${fps}`
    : "";
  return `[${index}:v]trim=duration=${duration},setpts=PTS-STARTPTS${motion},setsar=1,format=yuv420p[v${index}]`;
}

const photoUrls = new WeakMap<File, Promise<string>>();

export function readDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Cannot read file."));
    reader.onerror = () => reject(reader.error ?? new Error("Cannot read file."));
    reader.readAsDataURL(blob);
  });
}

async function loadImage(url: string): Promise<HTMLImageElement> {
  const image = new Image();
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("Image format is not supported on this device."));
    image.src = url;
  });
  return image;
}

export function photoDataUrl(file: File): Promise<string> {
  let pending = photoUrls.get(file);
  if (!pending) {
    pending = readDataUrl(file).then(async (url) => {
      try {
        await loadImage(url);
        return url;
      } catch (error) {
        const bridge = (window as Window & { NativeExport?: { decodeImage(data: string): string } }).NativeExport;
        if (!bridge || !/\.(heic|heif)$/i.test(file.name)) throw error;
        const result = JSON.parse(bridge.decodeImage(url)) as { data?: string; error?: string };
        if (!result.data) throw new Error(result.error || "Cannot decode this image.");
        await loadImage(result.data);
        return result.data;
      }
    }).catch((error) => { photoUrls.delete(file); throw error; });
    photoUrls.set(file, pending);
  }
  return pending;
}

export async function preparePhoto(file: File): Promise<File> {
  const image = await loadImage(await photoDataUrl(file));
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx || !canvas.width || !canvas.height) throw new Error(`Cannot prepare photo: ${file.name}`);
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0);
  const url = canvas.toDataURL("image/jpeg", 0.95);
  if (!url.startsWith("data:image/jpeg;base64,")) throw new Error(`Cannot convert photo: ${file.name}`);
  const blob = await (await fetch(url)).blob();
  const result = new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg", lastModified: file.lastModified });
  photoUrls.set(result, Promise.resolve(url));
  return result;
}

export function drawPhoto(ctx: CanvasRenderingContext2D, image: HTMLImageElement, width: number, height: number, photo: PhotoSettings) {
    const cover = Math.max(width / image.naturalWidth, height / image.naturalHeight);
    const contain = Math.min(width / image.naturalWidth, height / image.naturalHeight);
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, width, height);
    if (photo.framing === "blur") {
      ctx.save();
      ctx.filter = `blur(${Math.max(width, height) * 0.025}px)`;
      const scale = cover * 1.15;
      ctx.drawImage(image, (width - image.naturalWidth * scale) / 2, (height - image.naturalHeight * scale) / 2, image.naturalWidth * scale, image.naturalHeight * scale);
      ctx.restore();
    }
    const scale = photo.framing === "fill" ? cover : contain;
    const w = image.naturalWidth * scale;
    const h = image.naturalHeight * scale;
    const x = photo.framing === "fill" ? (width - w) * photo.positionX / 100 : (width - w) / 2;
    const y = photo.framing === "fill" ? (height - h) * photo.positionY / 100 : (height - h) / 2;
    ctx.drawImage(image, x, y, w, h);
}

export async function photoAsPng(file: File, width: number, height: number, photo: PhotoSettings, dataUrl?: string): Promise<Blob> {
    const image = await loadImage(dataUrl ?? await photoDataUrl(file));
    if (!image.naturalWidth || !image.naturalHeight) throw new Error(`Invalid photo: ${file.name}`);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Photo rendering is unavailable.");
    drawPhoto(ctx, image, width, height, photo);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error(`Cannot prepare photo: ${file.name}`)), "image/png"));
}
