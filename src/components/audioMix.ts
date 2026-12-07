export function extraAudioFilters(musicIndex: number, voiceIndex: number, musicVolume: number, voiceVolume: number): string[] {
  const filters: string[] = [];
  const inputs = ["[baseaudio]"];
  if (musicIndex >= 0) {
    filters.push(`[${musicIndex}:a]volume=${musicVolume}[bgm]`);
    inputs.push("[bgm]");
  }
  if (voiceIndex >= 0) {
    filters.push(`[${voiceIndex}:a]volume=${voiceVolume}[voiceover]`);
    inputs.push("[voiceover]");
  }
  if (inputs.length > 1) filters.push(`${inputs.join("")}amix=inputs=${inputs.length}:duration=first:dropout_transition=0:normalize=0[outa]`);
  return filters;
}
