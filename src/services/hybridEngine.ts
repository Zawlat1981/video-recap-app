import type { StoryBible } from "../components/aiMemory";
import type { DirectorInput } from "./aiDirector";
import { GeminiError, generateGemini } from "./geminiEngine";

export async function generateHybrid(options: {
  key: string;
  online: boolean;
  offlineOnly?: boolean;
  input: DirectorInput;
  onReply: (text: string, source: "gemini" | "offline") => void;
  onWarning: (message: string) => void;
  onFallback: () => void;
  offline: (input: DirectorInput, onReply: (text: string) => void) => Promise<StoryBible>;
}): Promise<StoryBible> {
  const { key, online, offlineOnly, input, onReply, onWarning, onFallback, offline } = options;
  if (!offlineOnly && key && online) {
    let received = false;
    try {
      return await generateGemini(key, input, (text) => { received = true; onReply(text, "gemini"); }, onWarning);
    } catch (error) {
      if (!(error instanceof GeminiError) || !error.canFallback || received) throw error;
      onFallback();
    }
  } else if (!offlineOnly && key && !online) {
    onFallback();
  }
  return offline(input, (text) => onReply(text, "offline"));
}
