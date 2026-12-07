import { runDirector } from "./aiDirector";
import type { ChatTurn, DirectorInput } from "./aiDirector";

export const GEMINI_KEY = "clipnest-gemini-api-key";
const MODEL = "gemini-2.5-flash";

export class GeminiError extends Error {
  constructor(message: string, readonly canFallback: boolean) {
    super(message);
  }
}

export async function geminiComplete(key: string, messages: ChatTurn[], maxTokens: number): Promise<string> {
  const system = messages.filter((item) => item.role === "system").map((item) => item.content).join("\n\n");
  const contents = messages.filter((item) => item.role !== "system").map((item) => ({
    role: item.role === "assistant" ? "model" : "user",
    parts: [{ text: item.content }],
  }));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents, generationConfig: { maxOutputTokens: maxTokens, thinkingConfig: { thinkingBudget: 0 } } }),
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new GeminiError(`Gemini request failed (HTTP ${response.status}). Check your key or try again.`, response.status === 429 || response.status === 408 || response.status >= 500);
    }
    const data = await response.json() as { candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[]; promptFeedback?: { blockReason?: string } };
    const text = data.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("").trim();
    if (!text) throw new GeminiError(`Gemini returned no text${data.promptFeedback?.blockReason ? `: ${data.promptFeedback.blockReason}` : ""}.`, false);
    return text;
  } catch (error) {
    if (error instanceof GeminiError) throw error;
    if (error instanceof SyntaxError) throw new GeminiError("Gemini returned an invalid response.", false);
    throw new GeminiError("Gemini connection failed or timed out.", true);
  } finally {
    clearTimeout(timer);
  }
}

export function generateGemini(key: string, input: DirectorInput, onReply: (text: string) => void, onWarning: (message: string) => void) {
  return runDirector((messages, maxTokens) => geminiComplete(key, messages, maxTokens), input, onReply, onWarning);
}

export async function testGeminiKey(key: string) {
  await geminiComplete(key, [{ role: "user", content: "Reply OK." }], 128);
}
