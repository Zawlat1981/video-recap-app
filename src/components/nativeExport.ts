import { readDataUrl } from "./photoClip";

type ExportBridge = {
  hasStoragePermission(): boolean;
  requestStoragePermission(): void;
  beginSave(name: string, mime: string): string;
  appendSave(base64: string): string;
  finishSave(): string;
  abortSave(): void;
  shareLast(): string;
};

export function nativeExportBridge(): ExportBridge | undefined {
  return (window as Window & { NativeExport?: ExportBridge }).NativeExport;
}

function result(json: string): { name?: string } {
  const parsed = JSON.parse(json) as { name?: string; error?: string };
  if (parsed.error) throw new Error(parsed.error);
  return parsed;
}

export async function saveNativeVideo(bridge: ExportBridge, blob: Blob, name: string): Promise<string> {
  if (!bridge.hasStoragePermission()) {
    const granted = await new Promise<boolean>((resolve, reject) => {
      const timer = window.setTimeout(() => { window.removeEventListener("clipnest-storage-permission", listener); reject(new Error("Storage permission request timed out.")); }, 60000);
      const listener = (event: Event) => {
        window.clearTimeout(timer);
        window.removeEventListener("clipnest-storage-permission", listener);
        resolve((event as CustomEvent<boolean>).detail);
      };
      window.addEventListener("clipnest-storage-permission", listener);
      try { bridge.requestStoragePermission(); } catch (error) { window.clearTimeout(timer); window.removeEventListener("clipnest-storage-permission", listener); reject(error); }
    });
    if (!granted) throw new Error("Downloads storage permission was denied.");
  }
  result(bridge.beginSave(name, blob.type));
  try {
    const chunkSize = 512 * 1024;
    for (let offset = 0; offset < blob.size; offset += chunkSize) {
      const data = await readDataUrl(blob.slice(offset, offset + chunkSize));
      result(bridge.appendSave(data.slice(data.indexOf(",") + 1)));
    }
    const saved = result(bridge.finishSave()).name;
    if (!saved) throw new Error("Android did not confirm the saved filename.");
    return saved;
  } catch (error) {
    bridge.abortSave();
    throw error;
  }
}

export function shareNativeVideo(bridge: ExportBridge) {
  result(bridge.shareLast());
}
