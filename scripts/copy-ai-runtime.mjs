import { copyFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const source = join("node_modules", "@huggingface", "transformers", "dist");
const target = join("public", "ai-runtime");
await mkdir(target, { recursive: true });
for (const name of ["transformers.min.js", "ort-wasm-simd-threaded.jsep.mjs", "ort-wasm-simd-threaded.jsep.wasm"]) {
  await copyFile(join(source, name), join(target, name));
}

// The browser loads these files directly, so unresolved package imports would fail at runtime.
for (const name of ["transformers.min.js", "ort-wasm-simd-threaded.jsep.mjs"]) {
  const code = await readFile(join(target, name), "utf8");
  const bare = code.match(/(?:\bfrom\s*|\bimport\s*\(?\s*)["']onnxruntime[^"']*["']/);
  if (bare) throw new Error(`${name} has an unresolved ONNX Runtime import: ${bare[0]}`);
}
