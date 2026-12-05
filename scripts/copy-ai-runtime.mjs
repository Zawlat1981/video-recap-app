import { copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

const source = join("node_modules", "@huggingface", "transformers", "dist");
const target = join("public", "ai-runtime");
await mkdir(target, { recursive: true });
for (const name of ["transformers.web.min.js", "ort-wasm-simd-threaded.jsep.mjs", "ort-wasm-simd-threaded.jsep.wasm"]) {
  await copyFile(join(source, name), join(target, name));
}
