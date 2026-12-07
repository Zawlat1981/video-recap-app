import type { Clip } from "./editorDraft";

export function previewTimelineTime(clips: Clip[], selected: number, time: number, speed: number, durations: ReadonlyMap<string, number>): number | null {
  const current = clips[selected];
  if (!current) return null;
  let offset = 0;
  for (const clip of clips.slice(0, selected)) {
    const end = clip.end ?? durations.get(clip.id);
    if (end === undefined || !Number.isFinite(end) || end <= clip.start) return null;
    offset += end - clip.start;
  }
  return (offset + Math.max(0, time - current.start)) / speed;
}
