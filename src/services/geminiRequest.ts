const MODELS = ["gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-3.6-flash"];
const API = "https://generativelanguage.googleapis.com/v1beta/models";
let cached: { key: string; model: string } | null = null;

export class GeminiDiscoveryError extends Error {}

async function discoverModel(key: string, signal: AbortSignal, tried: Set<string>): Promise<string | Response | null> {
  let token = "";
  const seenTokens = new Set<string>();
  for (let page = 0; page < 10; page++) {
    const url = new URL(API);
    if (token) url.searchParams.set("pageToken", token);
    const options: RequestInit = { headers: { "x-goog-api-key": key }, signal, cache: "no-store", referrerPolicy: "no-referrer" };
    let response = await fetch(url.toString(), options);
    if (response.status === 401 || response.status === 403) {
      url.searchParams.set("key", key);
      response = await fetch(url.toString(), { signal, cache: "no-store", referrerPolicy: "no-referrer" });
    }
    if (!response.ok) return response;
    let data: unknown;
    try { data = await response.json(); }
    catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      throw new GeminiDiscoveryError("Gemini returned an invalid model list.");
    }
    if (!data || typeof data !== "object" || ("models" in data && !Array.isArray(data.models))) {
      throw new GeminiDiscoveryError("Gemini returned an invalid model list.");
    }
    for (const entry of "models" in data && Array.isArray(data.models) ? data.models : []) {
      if (!entry || typeof entry !== "object") continue;
      const { name, supportedGenerationMethods } = entry;
      if (typeof name !== "string" || !/^models\/gemini-[a-z0-9._-]*flash[a-z0-9._-]*$/i.test(name) ||
        /(?:^|[-.])(image|tts|live|embedding|audio|preview-tts)(?:[-.]|$)/i.test(name) ||
        !Array.isArray(supportedGenerationMethods) || !supportedGenerationMethods.includes("generateContent")) continue;
      const model = name.slice("models/".length);
      if (!tried.has(model)) return model;
    }
    const next = "nextPageToken" in data ? data.nextPageToken : undefined;
    if (next === undefined || next === "") return null;
    if (typeof next !== "string" || seenTokens.has(next)) throw new GeminiDiscoveryError("Gemini returned an invalid model list page token.");
    seenTokens.add(next);
    token = next;
  }
  throw new GeminiDiscoveryError("Gemini model discovery exceeded the page limit.");
}

export async function geminiRequest(key: string, body: object, signal: AbortSignal): Promise<Response> {
  if (cached?.key !== key) cached = null;
  const candidates = cached ? [cached.model, ...MODELS] : [...MODELS];
  const tried = new Set<string>();
  const init: RequestInit = {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify(body),
    signal,
  };
  let discoveries = 0;
  let discoveryExhausted = false;
  let lastResponse: Response | null = null;
  while (candidates.length) {
    const model = candidates.shift()!;
    if (tried.has(model)) continue;
    tried.add(model);
    const response = await fetch(`${API}/${model}:generateContent`, init);
    if (response.ok) {
      cached = { key, model };
      return response;
    }
    lastResponse = response;
    if (response.status !== 404 && response.status !== 503) return response;
    if (response.status === 404) {
      if (cached?.key === key && cached.model === model) cached = null;
      if (!discoveryExhausted && discoveries < 3) {
        discoveries++;
        const found = await discoverModel(key, signal, tried);
        if (typeof found === "string") candidates.unshift(found);
        else {
          discoveryExhausted = true;
          if (found && found.status !== 404) return found;
        }
      }
    }
  }
  if (lastResponse?.status === 404 && discoveries) throw new GeminiDiscoveryError("No available Gemini Flash model supports generateContent for this key.");
  if (lastResponse) return lastResponse;
  throw new GeminiDiscoveryError("No Gemini models were available to try.");
}
