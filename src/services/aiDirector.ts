import { extractionMessages, memoryPrompt, parseBible } from "../components/aiMemory";
import type { ModelMemory, StoryBible } from "../components/aiMemory";
import { SYSTEM_PROMPT } from "../components/aiPrompt";

export type ChatTurn = { role: "system" | "user" | "assistant"; content: string };
export type Complete = (messages: ChatTurn[], maxTokens: number) => Promise<string>;
export type DirectorInput = { messages: { role: "user" | "assistant"; content: string }[]; memory: ModelMemory };

/**
 * Engine-independent Director pipeline: Director's Memory is injected into the system prompt,
 * the script is generated, then the Story Bible is refreshed. Web and native engines both run
 * this, so memory behaves identically on every platform.
 */
export async function runDirector(complete: Complete, { messages, memory }: DirectorInput, onScript: (text: string) => void): Promise<StoryBible> {
  const output = (await complete([{ role: "system", content: SYSTEM_PROMPT + memoryPrompt(memory) }, ...messages], 700)).trim();
  if (!output) throw new Error("AI returned an empty script. Try another idea.");
  onScript(output);
  // The script is already delivered; a failed memory update must not discard it.
  let storyBible = memory.storyBible;
  try {
    const lastUser = [...messages].reverse().find((item) => item.role === "user")?.content ?? "";
    storyBible = parseBible(await complete(extractionMessages(storyBible, lastUser, output), 300), storyBible);
  } catch {
    // Keep the previous story bible.
  }
  return storyBible;
}
