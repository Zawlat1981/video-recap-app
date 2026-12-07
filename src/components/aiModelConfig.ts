// Qwen2.5 0.5B q4 (~786 MB) stays well under Android Chrome's per-tab WebAssembly memory limit.
// The 1.5B q4 file is 1.8 GB and crashes mobile tabs while initializing.
export const MODEL = "onnx-community/Qwen2.5-0.5B-Instruct";
export const REVISION = "22942cb7d7ba4cc81bb4673549ca4d4614469b5e";
export const MODEL_BYTES = 786_156_820;
export const MODEL_BASE = `https://huggingface.co/${MODEL}/resolve/${REVISION}/`;
export const MODEL_URL = `${MODEL_BASE}onnx/model_q4.onnx`;
