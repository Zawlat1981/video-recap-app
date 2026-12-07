import { requestPersistentStorage } from "../components/aiStorage";
import { clearOldModelCaches } from "../components/aiCacheCleanup";
import { MODEL_BASE, MODEL_BYTES } from "../components/aiModelConfig";
import type { StoryBible } from "../components/aiMemory";
import type { DirectorInput } from "./aiDirector";
import type { AIEngine, EngineInfo, LoadHandlers } from "./aiEngine";

export const WEB_INFO: EngineInfo = {
  kind: "web",
  label: "0.5B",
  description: "Qwen2.5 0.5B",
  bytes: MODEL_BYTES,
};

type WorkerMessage =
  | { type: "progress"; loaded: number; total: number }
  | { type: "initializing" }
  | { type: "ready"; workerUrl: string }
  | { type: "result"; text: string }
  | { type: "memory"; storyBible: StoryBible }
  | { type: "warning"; message: string }
  | { type: "error"; message: string };

const RUNTIME_FILES = ["/ai-runtime/transformers.min.js", "/ai-runtime/ort-wasm-simd-threaded.jsep.mjs", "/ai-runtime/ort-wasm-simd-threaded.jsep.wasm"];

/** Browser engine: Transformers.js (ONNX/WASM) in a module worker. */
export function createWebEngine(): AIEngine {
  let worker: Worker | null = null;
  let disposed = false;

  const dispose = () => {
    disposed = true;
    worker?.terminate();
    worker = null;
  };

  async function load({ onProgress, onWarning }: LoadHandlers) {
    const storageResult = await requestPersistentStorage(navigator.storage);
    if (disposed) return;
    if (storageResult) onWarning(storageResult);
    if (!navigator.serviceWorker?.controller || !("caches" in window)) {
      throw new Error("Offline storage is not ready. Open the app online, allow offline setup, then reload.");
    }
    for (const path of RUNTIME_FILES) {
      const response = await fetch(path);
      if (!response.ok || !await caches.match(new URL(path, location.origin).href)) {
        throw new Error("Offline AI runtime could not be cached. Check storage and internet, then retry.");
      }
    }
    if (disposed) return;
    const instance = new Worker(new URL("../components/aiScript.worker.ts", import.meta.url), { type: "module" });
    worker = instance;
    await new Promise<void>((resolve, reject) => {
      instance.onmessage = async ({ data }: MessageEvent<WorkerMessage>) => {
        if (worker !== instance) return;
        if (data.type === "progress") onProgress(data.total > 0 ? Math.min(100, Math.floor(data.loaded / data.total * 100)) : null);
        if (data.type === "initializing") onProgress(null);
        if (data.type === "ready") {
          try {
            if (!await caches.match(data.workerUrl)) throw new Error("Offline AI worker could not be cached. Check storage and retry.");
            resolve();
          } catch (error) {
            reject(error);
          }
        }
        if (data.type === "error") reject(new Error(data.message));
      };
      instance.onerror = (event) => {
        if (worker === instance) reject(new Error(`AI worker failed: ${event.message || "Unable to initialize the offline engine."}`));
      };
      instance.postMessage({ type: "load" });
    });
  }

  function generate(input: DirectorInput, onScript: (text: string) => void, onWarning?: (message: string) => void) {
    const instance = worker;
    if (!instance) return Promise.reject(new Error("Load the offline AI first."));
    return new Promise<StoryBible>((resolve, reject) => {
      instance.onmessage = ({ data }: MessageEvent<WorkerMessage>) => {
        if (worker !== instance) return;
        if (data.type === "result") onScript(data.text);
        if (data.type === "warning") onWarning?.(data.message);
        if (data.type === "memory") resolve(data.storyBible);
        if (data.type === "error") reject(new Error(data.message));
      };
      instance.onerror = (event) => reject(new Error(`AI worker failed: ${event.message || "Unable to run the offline engine."}`));
      instance.postMessage({ type: "generate", ...input });
    });
  }

  return {
    info: WEB_INFO,
    async isCached() {
      if (!("caches" in window) || !navigator.serviceWorker?.controller) return false;
      const cache = await caches.open("transformers-cache");
      const files = ["config.json", "tokenizer.json", "tokenizer_config.json", "onnx/model_q4.onnx"];
      return (await Promise.all(files.map((file) => cache.match(MODEL_BASE + file)))).every(Boolean);
    },
    load,
    generate,
    dispose,
    async clearOldCaches() {
      const removed = await clearOldModelCaches(caches, MODEL_BASE);
      return removed ? `Old cached model files cleared (${removed}).` : "No old cached models found.";
    },
  };
}
