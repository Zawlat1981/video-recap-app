import type { ChatMessage } from "./aiChat";

export type StoryBible = { characters: string; locations: string; plot: string };
export type DirectorRules = { rules: string; lessons: string };
export type Memory = { storyBible: StoryBible; directorRules: DirectorRules; chatHistory: ChatMessage[] };
export type ModelMemory = Pick<Memory, "storyBible" | "directorRules">;

export const MEMORY_KEY = "clipnest-ai-script-memory-v2";
const LEGACY_CHAT_KEY = "clipnest-ai-script-chat-v1";
const STORED_MESSAGES = 100;
export const SECTION_CHARS = 800;

type MemoryStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export const emptyMemory = (): Memory => ({
  storyBible: { characters: "", locations: "", plot: "" },
  directorRules: { rules: "", lessons: "" },
  chatHistory: [],
});

const section = (value: unknown) => typeof value === "string" ? value.slice(0, SECTION_CHARS) : "";

function parseMessages(value: unknown): ChatMessage[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is ChatMessage => !!item && typeof item === "object"
    && typeof item.id === "string" && (item.role === "user" || item.role === "assistant")
    && typeof item.content === "string" && typeof item.createdAt === "number").slice(-STORED_MESSAGES);
}

// Reads the history saved before the memory bank existed.
function legacyChat(storage: MemoryStorage | undefined): ChatMessage[] {
  try {
    return parseMessages(JSON.parse(storage?.getItem(LEGACY_CHAT_KEY) ?? "[]"));
  } catch {
    return [];
  }
}

export function loadMemory(storage: MemoryStorage | undefined): Memory {
  try {
    const raw = storage?.getItem(MEMORY_KEY);
    if (!raw) return { ...emptyMemory(), chatHistory: legacyChat(storage) };
    const data = JSON.parse(raw) as { storyBible?: Record<string, unknown>; directorRules?: Record<string, unknown>; chatHistory?: unknown };
    return {
      storyBible: { characters: section(data.storyBible?.characters), locations: section(data.storyBible?.locations), plot: section(data.storyBible?.plot) },
      directorRules: { rules: section(data.directorRules?.rules), lessons: section(data.directorRules?.lessons) },
      chatHistory: parseMessages(data.chatHistory),
    };
  } catch {
    return emptyMemory();
  }
}

// Returns an error message when the memory could not be saved.
export function saveMemory(storage: MemoryStorage | undefined, memory: Memory): string {
  if (!storage) return "Memory could not be saved: browser storage is unavailable.";
  try {
    const { storyBible: b, directorRules: r, chatHistory } = memory;
    if (b.characters || b.locations || b.plot || r.rules || r.lessons || chatHistory.length) {
      storage.setItem(MEMORY_KEY, JSON.stringify({ version: 2, ...memory, chatHistory: chatHistory.slice(-STORED_MESSAGES) }));
    } else {
      storage.removeItem(MEMORY_KEY);
    }
    storage.removeItem(LEGACY_CHAT_KEY);
    return "";
  } catch (error) {
    return `Memory could not be saved on this device. ${error instanceof Error ? error.message : ""}`.trim();
  }
}

// Adds a line, skipping duplicates and dropping the oldest lines to stay within the limit.
export function appendLine(existing: string, line: string): string {
  const clean = line.replace(/\s+/g, " ").trim().slice(0, 200);
  if (!clean) return existing;
  const lines = existing.split("\n").filter(Boolean);
  if (lines.some((item) => item.replace(/^- /, "").toLowerCase() === clean.toLowerCase())) return existing;
  lines.push(`- ${clean}`);
  while (lines.join("\n").length > SECTION_CHARS && lines.length > 1) lines.shift();
  return lines.join("\n").slice(-SECTION_CHARS);
}

const RULE = /\b(always|never|from now on|remember|prefer|make sure|every scene|don't|do not|avoid|must)\b|အမြဲ|မှတ်ထား|ဘယ်တော့မှ|မလုပ်ပါနဲ့|ရှောင်/i;
const CORRECTION = /\b(change|instead|rather than|should be|replace|fix|wrong|rewrite|too (?:long|short|dark|bright)|make (?:it|him|her|them|the))\b|ပြောင်း|အစား|မှား|ပြင်/i;

// Stores explicit preferences as rules and corrections as lessons learned.
export function learnFromUser(rules: DirectorRules, text: string): DirectorRules {
  if (RULE.test(text)) return { ...rules, rules: appendLine(rules.rules, text) };
  if (CORRECTION.test(text)) return { ...rules, lessons: appendLine(rules.lessons, text) };
  return rules;
}

export function memoryPrompt({ storyBible: b, directorRules: r }: ModelMemory): string {
  const bible = [["Characters", b.characters], ["Locations", b.locations], ["Plot", b.plot]].filter(([, v]) => v.trim()).map(([k, v]) => `${k}: ${v.trim()}`);
  const rules = [["Rules", r.rules], ["Lessons learned", r.lessons]].filter(([, v]) => v.trim()).map(([k, v]) => `${k}:\n${v.trim()}`);
  return [
    bible.length ? `\n\nSTORY BIBLE (keep the story consistent with this):\n${bible.join("\n")}` : "",
    rules.length ? `\n\nDIRECTOR'S RULES AND LESSONS LEARNED (always follow these):\n${rules.join("\n")}` : "",
  ].join("");
}

export function extractionMessages(bible: StoryBible, userText: string, reply: string) {
  return [
    { role: "system" as const, content: `You maintain a story bible for a film script. Update it using the latest exchange. Keep every existing character, appearance, outfit, location and plot fact unless the user changed it. Be concise. Reply with exactly these three lines and nothing else:
CHARACTERS: names with appearance and outfit
LOCATIONS: places
PLOT: short plot summary` },
    { role: "user" as const, content: `Current story bible:\nCHARACTERS: ${bible.characters}\nLOCATIONS: ${bible.locations}\nPLOT: ${bible.plot}\n\nUser message:\n${userText.slice(0, 1000)}\n\nAI script:\n${reply.slice(0, 1500)}` },
  ];
}

// Ignores sections that are missing or that shrink sharply, which usually means the model output was cut off.
export function parseBible(text: string, previous: StoryBible): StoryBible {
  const next = { ...previous };
  for (const [key, label] of [["characters", "CHARACTERS"], ["locations", "LOCATIONS"], ["plot", "PLOT"]] as const) {
    const value = new RegExp(`^[\\s*#-]*${label}\\s*:\\s*(.+)$`, "im").exec(text)?.[1].trim().slice(0, SECTION_CHARS);
    if (!value || (previous[key].length > 200 && value.length < previous[key].length / 2)) continue;
    next[key] = value;
  }
  return next;
}
