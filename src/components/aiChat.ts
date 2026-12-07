export type ChatMessage = { id: string; role: "user" | "assistant"; content: string; createdAt: number; source?: "gemini" | "gemma" | "qwen"; mode?: "director" | "assistant" };

export const CONTEXT_MESSAGES = 6;
export const CONTEXT_CHARS = 4000;

// Keeps the newest messages within a message and character budget to bound model memory.
export function contextMessages(messages: ChatMessage[]): { role: "user" | "assistant"; content: string }[] {
  const selected: ChatMessage[] = [];
  let chars = 0;
  for (const message of messages.slice(-CONTEXT_MESSAGES).reverse()) {
    if (selected.length && chars + message.content.length > CONTEXT_CHARS) break;
    selected.unshift(message);
    chars += message.content.length;
  }
  while (selected[0]?.role === "assistant") selected.shift();
  return selected.map(({ role, content }) => ({ role, content }));
}
