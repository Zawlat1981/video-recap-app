const MODELS = ["gemini-2.5-flash", "gemini-2.5-flash-lite"] as const;

export async function geminiRequest(key: string, body: object, signal: AbortSignal): Promise<Response> {
  const init: RequestInit = {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify(body),
    signal,
  };
  const url = (model: string) => `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const response = await fetch(url(MODELS[0]), init);
  if (response.status !== 404 && response.status !== 503) return response;
  return fetch(url(MODELS[1]), init);
}
