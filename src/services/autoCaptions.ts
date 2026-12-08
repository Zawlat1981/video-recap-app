import { readDataUrl } from "../components/photoClip";

export type TimedCaption = { start: number; end: number; text: string };

export function parseCaptions(text: string): TimedCaption[] {
  const parsed: unknown = JSON.parse(text);
  if (!Array.isArray(parsed) || !parsed.length) throw new Error("Gemini returned no captions.");
  return parsed.map((item: unknown) => {
    if (!item || typeof item !== "object") throw new Error("Gemini returned an invalid caption.");
    const caption = item as Record<string, unknown>;
    if (typeof caption.start !== "number" || !Number.isFinite(caption.start) || caption.start < 0 ||
      typeof caption.end !== "number" || !Number.isFinite(caption.end) || caption.end <= caption.start ||
      typeof caption.text !== "string" || !caption.text.trim()) throw new Error("Gemini returned an invalid caption.");
    return { start: caption.start, end: caption.end, text: caption.text.trim() };
  });
}

export async function transcribeAudio(key: string, audio: Blob): Promise<TimedCaption[]> {
  if (!audio.size) throw new Error("The audio file is empty.");
  if (audio.size > 14 * 1024 * 1024) throw new Error("Audio is too large for inline transcription. Use a file under 14 MB.");
  const mimeType = audio.type.split(";")[0];
  if (!mimeType.startsWith("audio/")) throw new Error("The audio format is not recognized. Select an audio file with a supported MIME type.");
  const url = await readDataUrl(audio);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120000);
  try {
    const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{ parts: [{ text: "Transcribe the spoken audio in its original language. Return concise subtitles with accurate start and end times in seconds, typically 3–6 seconds each and at most two short lines. Do not invent words or translate." }, { inlineData: { mimeType, data: url.slice(url.indexOf(",") + 1) } }] }],
        generationConfig: { responseMimeType: "application/json", responseSchema: { type: "ARRAY", items: { type: "OBJECT", properties: { start: { type: "NUMBER" }, end: { type: "NUMBER" }, text: { type: "STRING" } }, required: ["start", "end", "text"] } }, maxOutputTokens: 8192, thinkingConfig: { thinkingBudget: 0 } },
      }),
    });
    if (!response.ok) throw new Error(`Gemini transcription failed (HTTP ${response.status}). Check your key, quota, audio format or connection.`);
    const data = await response.json() as { candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[] };
    const candidate = data.candidates?.[0];
    if (candidate?.finishReason !== "STOP") throw new Error(`Gemini transcription was incomplete (${candidate?.finishReason ?? "no response"}).`);
    const text = candidate.content?.parts?.map((part) => part.text ?? "").join("");
    if (!text) throw new Error("Gemini returned no captions.");
    return parseCaptions(text);
  } finally { clearTimeout(timer); }
}
