import { readDataUrl } from "../components/photoClip";
import { geminiRequest } from "./geminiRequest";

export type TimedCaption = { start: number; end: number; text: string };

export function parseCaptions(text: string): TimedCaption[] {
  const parsed: unknown = JSON.parse(text);
  if (!Array.isArray(parsed) || !parsed.length) throw new Error("Gemini returned no captions.");
  const captions = parsed.map((item: unknown) => {
    if (!item || typeof item !== "object") throw new Error("Gemini returned an invalid caption.");
    const caption = item as Record<string, unknown>;
    if (typeof caption.start !== "number" || !Number.isFinite(caption.start) || caption.start < 0 ||
      typeof caption.end !== "number" || !Number.isFinite(caption.end) || caption.end <= caption.start ||
      typeof caption.text !== "string" || !caption.text.trim()) throw new Error("Gemini returned an invalid caption.");
    return { start: caption.start, end: caption.end, text: caption.text.trim() };
  }).sort((a, b) => a.start - b.start);
  for (let i = 0; i < captions.length; i++) {
    const caption = captions[i];
    const next = captions[i + 1];
    if (next && next.start === caption.start) throw new Error("Gemini returned captions with duplicate start times. Please retry transcription.");
    caption.end = Math.min(caption.end, caption.start + 8, next?.start ?? Infinity);
  }
  return captions;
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
    const response = await geminiRequest(key, {
        contents: [{ parts: [{ text: "Transcribe the spoken audio in its original language, including Burmese speech in Burmese. Return short, punchy news-style subtitles, each a single line of approximately 8–12 words at most and typically 3–5 seconds long. Split longer speech into consecutive segments with accurate, non-overlapping start and end times in seconds. Do not invent words or translate." }, { inlineData: { mimeType, data: url.slice(url.indexOf(",") + 1) } }] }],
        generationConfig: { responseMimeType: "application/json", responseSchema: { type: "ARRAY", items: { type: "OBJECT", properties: { start: { type: "NUMBER" }, end: { type: "NUMBER" }, text: { type: "STRING" } }, required: ["start", "end", "text"] } }, maxOutputTokens: 8192 },
    }, controller.signal);
    if (!response.ok) throw new Error(`Gemini transcription failed (HTTP ${response.status}). Check your key, quota, audio format or connection.`);
    const data = await response.json() as { candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[] };
    const candidate = data.candidates?.[0];
    if (candidate?.finishReason !== "STOP") throw new Error(`Gemini transcription was incomplete (${candidate?.finishReason ?? "no response"}).`);
    const text = candidate.content?.parts?.map((part) => part.text ?? "").join("");
    if (!text) throw new Error("Gemini returned no captions.");
    return parseCaptions(text);
  } finally { clearTimeout(timer); }
}
