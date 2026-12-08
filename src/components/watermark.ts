export type WatermarkCorner = "top-left" | "top-right" | "bottom-left" | "bottom-right";
export type Watermark = {
  dataUrl: string;
  corner: WatermarkCorner;
  marginX: number;
  marginY: number;
  size: number;
  opacity: number;
};

export const WATERMARK_KEY = "clipnest-channel-watermark";
export const WATERMARK_DEFAULTS = { corner: "top-right", marginX: 3, marginY: 3, size: 14, opacity: 85 } as const;

export function parseWatermark(value: string): Watermark {
  const data: unknown = JSON.parse(value);
  if (!data || typeof data !== "object") throw new Error("Invalid saved logo.");
  const item = data as Record<string, unknown>;
  const validNumber = (n: unknown, min: number, max: number) => typeof n === "number" && Number.isFinite(n) && n >= min && n <= max;
  if (typeof item.dataUrl !== "string" || !/^data:image\/(?:png|jpe?g);base64,/i.test(item.dataUrl) ||
    (item.corner !== "top-left" && item.corner !== "top-right" && item.corner !== "bottom-left" && item.corner !== "bottom-right") ||
    !validNumber(item.marginX, 0, 30) || !validNumber(item.marginY, 0, 30) ||
    !validNumber(item.size, 5, 35) || !validNumber(item.opacity, 20, 100)) throw new Error("Invalid saved logo.");
  return item as Watermark;
}

export function watermarkPosition(width: number, height: number, logoWidth: number, logoHeight: number, settings: Watermark) {
  const marginX = width * settings.marginX / 100;
  const marginY = height * settings.marginY / 100;
  return {
    x: Math.round(settings.corner.endsWith("right") ? width - logoWidth - marginX : marginX),
    y: Math.round(settings.corner.startsWith("bottom") ? height - logoHeight - marginY : marginY),
  };
}

export async function watermarkCanvas(settings: Watermark, width: number): Promise<HTMLCanvasElement> {
  const image = new Image();
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("Cannot open the saved logo. Choose a PNG or JPG again."));
    image.src = settings.dataUrl;
  });
  if (!image.naturalWidth || !image.naturalHeight) throw new Error("The logo has invalid dimensions.");
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * settings.size / 100));
  canvas.height = Math.max(1, Math.round(canvas.width * image.naturalHeight / image.naturalWidth));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Logo rendering is unavailable.");
  ctx.globalAlpha = settings.opacity / 100;
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}
