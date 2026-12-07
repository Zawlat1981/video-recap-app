import type { StoryBible } from "../components/aiMemory";
import { runDirector } from "./aiDirector";
import type { ChatTurn, DirectorInput } from "./aiDirector";
import type { AIEngine, EngineInfo, LoadHandlers } from "./aiEngine";
import { createNativeClient, isNativeAndroid } from "./nativeClient";
import type { NativeWindow } from "./nativeClient";

export { isNativeAndroid };

export const NATIVE_INFO: EngineInfo = {
  kind: "native",
  label: "2B",
  description: "Gemma 2 2B Q4_K_M (native llama.cpp)",
  bytes: 1_708_582_752,
};

type NativeStatus = { cached: boolean; sizeBytes: number; loaded: boolean; model: string };

/** Android engine: Gemma 2 2B GGUF through window.NativeLLM. */
export function createNativeEngine(): AIEngine {
  const client = createNativeClient(window as unknown as NativeWindow);

  async function load({ onProgress }: LoadHandlers) {
    onProgress(null);
    const status = await client.call<NativeStatus>("status");
    if (!status.cached) {
      await client.call("download", {}, {
        onProgress: ({ loaded, total }) => onProgress(total > 0 ? Math.min(100, Math.floor(loaded / total * 100)) : null),
      });
    }
    onProgress(null);
    await client.call("load");
  }

  const complete = (messages: ChatTurn[], maxTokens: number) => client.call<string>("generate", { messages, maxTokens });

  return {
    info: NATIVE_INFO,
    isCached: async () => (await client.call<NativeStatus>("status")).cached,
    load,
    generate: (input: DirectorInput, onScript: (text: string) => void, onWarning?: (message: string) => void): Promise<StoryBible> => runDirector(complete, input, onScript, onWarning),
    dispose() {
      void client.call("cancel").catch(() => {});
      void client.call("unload").catch(() => {});
      client.dispose();
    },
    async clearOldCaches() {
      await client.call("deleteModel");
      return "Downloaded native model deleted. Tap Download to fetch it again.";
    },
  };
}
