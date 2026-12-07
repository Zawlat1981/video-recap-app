import { modelDownloadResponse } from "./aiModelDownload";

const MODEL = "onnx-community/Qwen2.5-1.5B-Instruct";
const REVISION = "d54957e3af1be04546436e874a60fe386041b244";
const MODEL_BYTES = 1_787_566_590;
const MODEL_URL = `https://huggingface.co/${MODEL}/resolve/${REVISION}/onnx/model_q4.onnx`;
const SYSTEM_PROMPT = `You are an expert Film Director and Prompt Engineer for Google Flow (Veo).
Turn the user's story idea into 2 or 3 cinematic scenes. For each scene, provide:
Scene Summary: a concise summary in Burmese.
Set Design & Costume: in English, describe the environment, lighting, character appearance, and clothing.
Google Flow Video Prompt: one ready-to-copy English paragraph describing the subject, action, set design, lighting, camera angle, and cinematic style. Keep any spoken dialogue in Burmese inside quotation marks.
Keep characters and costumes consistent across scenes.
For follow-up requests, continue the same story using the earlier messages. Keep character names, outfits and plot unless the user changes them, and write only the scenes or changes requested.`;

type Transformers = typeof import("@huggingface/transformers");
type Generator = Awaited<ReturnType<typeof createGenerator>>;
let generator: Generator | null = null;
let working = false;
const loadedFiles = new Set<string>();

function createGenerator(pipeline: Transformers["pipeline"], localOnly: boolean) {
  return pipeline("text-generation", MODEL, {
    dtype: "q4",
    device: "wasm",
    revision: REVISION,
    local_files_only: localOnly,
    progress_callback: (event) => {
      if (event.status === "done") loadedFiles.add(event.file);
    },
  });
}

async function cacheWeights() {
  const cache = await caches.open("transformers-cache");
  if (await cache.match(MODEL_URL)) return;
  if (!self.navigator.onLine) throw new Error("Model files are not cached. Connect to the internet to download them first.");
  const storage = await self.navigator.storage.estimate();
  if (storage.quota !== undefined && storage.usage !== undefined && storage.quota - storage.usage < MODEL_BYTES + 100_000_000) {
    throw new Error("Not enough browser storage for the 1.8 GB model. Free space or use a browser with a larger storage quota.");
  }
  const response = await fetch(MODEL_URL);
  await cache.put(MODEL_URL, modelDownloadResponse(response, MODEL_BYTES, (loaded) => {
    self.postMessage({ type: "progress", loaded, total: MODEL_BYTES });
  }));
}

async function cachedModel() {
  const cache = await caches.open("transformers-cache");
  const base = `https://huggingface.co/${MODEL}/resolve/${REVISION}/`;
  const files = [...new Set(["config.json", "tokenizer.json", "tokenizer_config.json", "onnx/model_q4.onnx", ...loadedFiles])];
  return (await Promise.all(files.map((file) => cache.match(base + file)))).every(Boolean);
}

async function load() {
  if (!("caches" in self)) throw new Error("Browser cache is unavailable. Use a secure browser with storage enabled.");
  const runtimeUrl = new URL("/ai-runtime/transformers.min.js", self.location.origin).href;
  const { env, pipeline }: Transformers = await import(/* webpackIgnore: true */ runtimeUrl);
  env.useBrowserCache = true;
  env.allowLocalModels = true;
  if (!env.backends.onnx.wasm) throw new Error("ONNX WebAssembly runtime is unavailable.");
  env.backends.onnx.wasm.wasmPaths = new URL("/ai-runtime/", self.location.origin).href;
  env.backends.onnx.wasm.numThreads = 1;
  loadedFiles.clear();
  await cacheWeights();
  self.postMessage({ type: "initializing" });
  const available = await cachedModel();
  if (!available && !self.navigator.onLine) throw new Error("Model files are not cached. Connect to the internet to download them first.");
  const next = await createGenerator(pipeline, available);
  if (!await cachedModel()) {
    await next.dispose();
    throw new Error("Model could not be saved for offline use. Check browser storage and retry.");
  }
  generator = next;
  self.postMessage({ type: "ready", workerUrl: self.location.href });
}

self.onmessage = async (event: MessageEvent<{ type: "load" } | { type: "generate"; messages: { role: "user" | "assistant"; content: string }[] }>) => {
  if (working) return;
  working = true;
  try {
    if (event.data.type === "load") {
      if (!generator) await load();
    } else {
      if (!generator) throw new Error("Load the offline AI first.");
      const result = await generator([
        { role: "system", content: SYSTEM_PROMPT },
        ...event.data.messages,
      ], { max_new_tokens: 700, do_sample: false });
      const first = result[0];
      if (Array.isArray(first) || !first) throw new Error("Invalid AI output.");
      const text = first.generated_text;
      const output = typeof text === "string" ? text : text[text.length - 1]?.content;
      if (typeof output !== "string" || !output.trim()) throw new Error("AI returned an empty script. Try another idea.");
      self.postMessage({ type: "result", text: output.trim() });
    }
  } catch (error) {
    self.postMessage({ type: "error", message: error instanceof Error ? error.message : String(error) });
  } finally {
    working = false;
  }
};
