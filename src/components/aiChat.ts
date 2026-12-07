export type ChatMessage = { id: string; role: "user" | "assistant"; content: string; createdAt: number };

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
  return selected.map(({ role, content }) => ({ role, content }));
}
