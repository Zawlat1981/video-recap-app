export type ChatMessage = { id: string; role: "user" | "assistant"; content: string; createdAt: number };

export const CHAT_KEY = "clipnest-ai-script-chat-v1";
const STORED_MESSAGES = 100;
export const CONTEXT_MESSAGES = 8;
export const CONTEXT_CHARS = 4000;

type ChatStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function loadChat(storage: ChatStorage | undefined): ChatMessage[] {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(CHAT_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is ChatMessage => !!item && typeof item === "object"
      && typeof item.id === "string" && (item.role === "user" || item.role === "assistant")
      && typeof item.content === "string" && typeof item.createdAt === "number").slice(-STORED_MESSAGES);
  } catch {
    return [];
  }
}

// Returns an error message when the history could not be saved.
export function saveChat(storage: ChatStorage | undefined, messages: ChatMessage[]): string {
  if (!storage) return "History could not be saved: browser storage is unavailable.";
  try {
    if (messages.length) storage.setItem(CHAT_KEY, JSON.stringify(messages.slice(-STORED_MESSAGES)));
    else storage.removeItem(CHAT_KEY);
    return "";
  } catch (error) {
    return `History could not be saved on this device. ${error instanceof Error ? error.message : ""}`.trim();
  }
}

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
