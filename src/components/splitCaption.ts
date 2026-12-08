export function splitCaptionText(text: string, duration: number): { text: string; start: number; end: number }[] {
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("Audio or video duration is unavailable.");
  const normalized = text.trim().replace(/\s+/g, " ");
  if (!normalized) throw new Error("Enter text in a subtitle first.");
  const graphemes = typeof Intl.Segmenter === "undefined"
    ? Array.from(normalized)
    : Array.from(new Intl.Segmenter("my", { granularity: "grapheme" }).segment(normalized), (part) => part.segment);
  const lines: string[] = [];
  while (graphemes.length) {
    let count = Math.min(35, graphemes.length);
    if (count < graphemes.length) {
      for (let i = count - 1; i >= 18; i--) {
        if (/\s|[။.!?]/u.test(graphemes[i])) { count = i + 1; break; }
      }
    }
    const line = graphemes.splice(0, count).join("").trim();
    if (line) lines.push(line);
  }
  const chunks: string[] = [];
  for (let i = 0; i < lines.length; i += 2) chunks.push(lines.slice(i, i + 2).join("\n"));
  if (duration / chunks.length < 0.1) throw new Error("The timeline is too short for this text.");
  return chunks.map((value, index) => ({ text: value, start: duration * index / chunks.length, end: duration * (index + 1) / chunks.length }));
}
