import type { Caption } from "./editorDraft";

export function applyCaptionStyle(captions: Caption[], selected: Caption): Caption[] {
  const { size, fontWeight, preset, color, outline, outlineColor, outlineWidth, shadow, background, backgroundColor, backgroundOpacity, width, x, y } = selected;
  return captions.map((caption) => ({
    ...caption, size, fontWeight, preset, color, outline, outlineColor, outlineWidth, shadow, background, backgroundColor, backgroundOpacity, width, x, y,
  }));
}
