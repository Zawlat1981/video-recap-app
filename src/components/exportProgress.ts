export function exportProgress(outputTime: number, outputDuration: number, previous: number): number {
  if (!Number.isFinite(outputTime) || outputTime < 0 || !Number.isFinite(outputDuration) || outputDuration <= 0) return previous;
  return Math.max(previous, Math.min(99, Math.floor(outputTime / 1_000_000 / outputDuration * 100)));
}
