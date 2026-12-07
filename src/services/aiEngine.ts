import type { StoryBible } from "../components/aiMemory";
import type { DirectorInput } from "./aiDirector";
import { createNativeEngine, isNativeAndroid, NATIVE_INFO } from "./nativeEngine";
import type { NativeWindow } from "./nativeClient";
import { createWebEngine, WEB_INFO } from "./webEngine";

export type EngineKind = "web" | "native";

export type EngineInfo = {
  kind: EngineKind;
  /** Short size label shown on buttons, e.g. "0.5B". */
  label: string;
  description: string;
  /** Approximate download size in bytes. */
  bytes: number;
};

export type LoadHandlers = {
  /** Download progress 0-100, or null while preparing/initialising. */
  onProgress: (percent: number | null) => void;
  /** Non-fatal notice, e.g. persistent storage was refused. */
  onWarning: (message: string) => void;
};

export interface AIEngine {
  readonly info: EngineInfo;
  isCached(): Promise<boolean>;
  /** Downloads (if needed) and loads the model; resolves when ready to generate. */
  load(handlers: LoadHandlers): Promise<void>;
  /** Runs the Director pipeline. onScript fires with the script; the promise resolves with the updated Story Bible. */
  generate(input: DirectorInput, onScript: (text: string) => void, onWarning?: (message: string) => void): Promise<StoryBible>;
  dispose(): void;
  clearOldCaches(): Promise<string>;
}

export { NATIVE_INFO, WEB_INFO };

/** Native Android (Capacitor APK) exposes window.NativeLLM; every regular browser does not. */
export function detectEngineKind(): EngineKind {
  return typeof window !== "undefined" && isNativeAndroid(window as unknown as NativeWindow) ? "native" : "web";
}

export const engineInfo = (kind: EngineKind): EngineInfo => (kind === "native" ? NATIVE_INFO : WEB_INFO);

export function createEngine(kind: EngineKind): AIEngine {
  return kind === "native" ? createNativeEngine() : createWebEngine();
}
