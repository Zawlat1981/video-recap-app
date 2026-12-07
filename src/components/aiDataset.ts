export type TrainingMessage = { role: "system" | "user" | "assistant"; content: string };
export type TrainingExample = { id: string; messages: TrainingMessage[]; directorRules: string[]; timestamp: number };

export const DATASET_KEY = "clipnest-ai-script-dataset-v1";
export const QUEUE_KEY = "clipnest-ai-script-share-queue-v1";
export const SHARE_KEY = "clipnest-ai-script-share-optin-v1";
export const MAX_EXAMPLES = 200;

type DataStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const ROLES = new Set(["system", "user", "assistant"]);

function parseExamples(value: unknown): TrainingExample[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is TrainingExample => !!item && typeof item === "object"
    && typeof item.id === "string" && typeof item.timestamp === "number"
    && Array.isArray(item.directorRules) && item.directorRules.every((rule: unknown) => typeof rule === "string")
    && Array.isArray(item.messages) && item.messages.length >= 2
    && item.messages.every((m: TrainingMessage) => !!m && ROLES.has(m.role) && typeof m.content === "string")).slice(-MAX_EXAMPLES);
}

export function loadExamples(storage: DataStorage | undefined, key: string): TrainingExample[] {
  try {
    return parseExamples(JSON.parse(storage?.getItem(key) ?? "[]"));
  } catch {
    return [];
  }
}

// Returns an error message when the examples could not be saved.
export function saveExamples(storage: DataStorage | undefined, key: string, examples: TrainingExample[]): string {
  if (!storage) return "Training examples could not be saved: browser storage is unavailable.";
  try {
    if (examples.length) storage.setItem(key, JSON.stringify(examples.slice(-MAX_EXAMPLES)));
    else storage.removeItem(key);
    return "";
  } catch (error) {
    return `Training examples could not be saved on this device. ${error instanceof Error ? error.message : ""}`.trim();
  }
}

export function loadShareOptIn(storage: Pick<Storage, "getItem"> | undefined): boolean {
  try {
    return storage?.getItem(SHARE_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveShareOptIn(storage: DataStorage | undefined, enabled: boolean): string {
  try {
    if (!storage) throw new Error("browser storage is unavailable");
    if (enabled) storage.setItem(SHARE_KEY, "1");
    else storage.removeItem(SHARE_KEY);
    return "";
  } catch (error) {
    return `Sharing preference could not be saved: ${error instanceof Error ? error.message : ""}`.trim();
  }
}

// Adds an example once per id, keeping the newest examples within the cap.
export function addExample(list: TrainingExample[], example: TrainingExample): TrainingExample[] {
  if (list.some((item) => item.id === example.id)) return list;
  return [...list, example].slice(-MAX_EXAMPLES);
}

export function buildExample(id: string, system: string, conversation: { role: "user" | "assistant"; content: string }[], rules: string, timestamp: number): TrainingExample {
  return {
    id,
    messages: [{ role: "system", content: system }, ...conversation],
    directorRules: rules.split("\n").map((line) => line.replace(/^- /, "").trim()).filter(Boolean),
    timestamp,
  };
}

// Best-effort removal of obvious personal identifiers; free text can still contain personal details.
export function redact(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[email]")
    .replace(/https?:\/\/\S+|www\.\S+/gi, "[link]")
    .replace(/(?<![\w.])\+?\d[\d\s().-]{7,}\d/g, "[number]");
}

export function anonymize(example: TrainingExample): TrainingExample {
  return {
    id: example.id,
    messages: example.messages.map((m) => m.role === "system" ? m : { ...m, content: redact(m.content) }),
    directorRules: example.directorRules.map(redact),
    timestamp: example.timestamp,
  };
}

// One JSON object per line in the standard chat fine-tuning format.
export function toJsonl(examples: TrainingExample[]): string {
  return examples.map(({ messages, directorRules, timestamp }) => JSON.stringify({ messages, directorRules, timestamp })).join("\n") + (examples.length ? "\n" : "");
}
