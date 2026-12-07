import type { Clip } from "./editorDraft";

export function photoVideoFilter(index: number, clip: Clip, width: number, height: number, fps: number): string {
  if (!clip.photo) throw new Error("Photo settings are missing.");
  const { duration, zoom } = clip.photo;
  const motion = zoom
    ? `,zoompan=z='1+0.1*min(on/${duration * fps},1)':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:s=${width}x${height}:fps=${fps}`
    : "";
  return `[${index}:v]trim=duration=${duration},setpts=PTS-STARTPTS${motion},setsar=1,format=yuv420p[v${index}]`;
}

export async function photoAsPng(file: File, width: number, height: number): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error(`Cannot open photo: ${file.name}`));
      image.src = url;
    });
    if (!image.naturalWidth || !image.naturalHeight) throw new Error(`Invalid photo: ${file.name}`);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Photo rendering is unavailable.");
    const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
    const w = image.naturalWidth * scale;
    const h = image.naturalHeight * scale;
    ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error(`Cannot prepare photo: ${file.name}`)), "image/png"));
  } finally { URL.revokeObjectURL(url); }
}
