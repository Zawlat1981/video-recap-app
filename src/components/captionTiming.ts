type TimedText = { start: number; end: number; text: string };
type Interval = { start: number; end: number };

export function activeCaptionIndex(captions: TimedText[], time: number | null): number {
  if (time === null) return -1;
  let selected = -1;
  captions.forEach((caption, index) => {
    if (caption.text.trim() && caption.start <= time && time < caption.end &&
      (selected === -1 || caption.start > captions[selected].start)) selected = index;
  });
  return selected;
}

export function captionVisibility(captions: TimedText[]): Interval[][] {
  const intervals: Interval[][] = captions.map(() => []);
  const events: { time: number; index: number; start: boolean }[] = [];
  captions.forEach((caption, index) => {
    if (!caption.text.trim() || !Number.isFinite(caption.start) || !Number.isFinite(caption.end) || caption.end <= caption.start) return;
    events.push({ time: caption.start, index, start: true }, { time: caption.end, index, start: false });
  });
  events.sort((a, b) => a.time - b.time);
  const active = new Set<number>();
  let previous = 0;
  for (let i = 0; i < events.length;) {
    const time = events[i].time;
    if (time > previous && active.size) {
      let selected = -1;
      for (const index of active) {
        if (selected === -1 || captions[index].start > captions[selected].start ||
          (captions[index].start === captions[selected].start && index < selected)) selected = index;
      }
      const current = intervals[selected];
      const last = current[current.length - 1];
      if (last && last.end === previous) last.end = time;
      else current.push({ start: previous, end: time });
    }
    while (i < events.length && events[i].time === time) {
      const event = events[i++];
      if (event.start) active.add(event.index);
      else active.delete(event.index);
    }
    previous = time;
  }
  return intervals;
}
