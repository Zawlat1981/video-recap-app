import { extractionMessages, memoryPrompt, parseBible } from "../components/aiMemory";
import type { ModelMemory, StoryBible } from "../components/aiMemory";
import { SYSTEM_PROMPT } from "../components/aiPrompt";

export type ChatTurn = { role: "system" | "user" | "assistant"; content: string };
export type Complete = (messages: ChatTurn[], maxTokens: number) => Promise<string>;
export type AIMode = "director" | "assistant";
export type DirectorInput = { messages: { role: "user" | "assistant"; content: string }[]; memory: ModelMemory; mode: AIMode };
const ASSISTANT_PROMPT = "You are a helpful personal assistant. Help with Burmese, Thai and English translation, writing, brainstorming and video editing. Answer naturally in the user's preferred language. Do not impose screenplay formatting.";

/**
 * Engine-independent Director pipeline: Director's Memory is injected into the system prompt,
 * the script is generated, then the Story Bible is refreshed. Web and native engines both run
 * this, so memory behaves identically on every platform.
 */
export async function runDirector(complete: Complete, { messages, memory, mode }: DirectorInput, onScript: (text: string) => void, onWarning?: (message: string) => void): Promise<StoryBible> {
  const prompt = mode === "director" ? SYSTEM_PROMPT : ASSISTANT_PROMPT;
  const output = (await complete([{ role: "system", content: prompt + memoryPrompt(memory) }, ...messages], 700)).trim();
  if (!output) throw new Error("AI returned an empty response. Try again.");
  onScript(output);
  if (mode === "assistant") return memory.storyBible;
  // The script is already delivered; a failed memory update must not discard it.
  let storyBible = memory.storyBible;
  try {
    const lastUser = [...messages].reverse().find((item) => item.role === "user")?.content ?? "";
    storyBible = parseBible(await complete(extractionMessages(storyBible, lastUser, output), 300), storyBible);
  } catch (error) {
    onWarning?.(`Story Bible could not be updated: ${error instanceof Error ? error.message : String(error)}`);
  }
  return storyBible;
}
