import { useEffect, useReducer, useRef } from "react";
import { readDataUrl } from "./photoClip";

function seekAudio(audio: HTMLAudioElement, time: number) {
  audio.currentTime = time;
}

function setVolume(audio: HTMLAudioElement, gain: GainNode | null, volume: number) {
  if (gain) gain.gain.value = volume;
  else audio.volume = Math.min(1, volume);
}

export function usePreviewAudio(music: File | null, voice: Blob | null, musicVolume: number, voiceVolume: number, playing: boolean, time: number | null, onError: (message: string) => void) {
  const tracks = useRef<{ audio: HTMLAudioElement; music: boolean; gain: GainNode | null }[]>([]);
  const context = useRef<AudioContext | null>(null);
  const report = useRef(onError);
  const failed = useRef(new WeakSet<HTMLAudioElement>());
  const [revision, refresh] = useReducer((value: number) => value + 1, 0);
  useEffect(() => { report.current = onError; }, [onError]);

  useEffect(() => {
    let active = true;
    const audioContext = typeof AudioContext === "undefined" ? null : new AudioContext();
    context.current = audioContext;
    tracks.current = [];
    for (const { file, music: isMusic } of [{ file: music, music: true }, { file: voice, music: false }]) {
      if (!file) continue;
      void readDataUrl(file).then((url) => {
        if (!active) return;
        const audio = new Audio(url);
        audio.preload = "auto";
        audio.loop = isMusic;
        const gain = audioContext?.createGain() ?? null;
        if (gain && audioContext) {
          audioContext.createMediaElementSource(audio).connect(gain);
          gain.connect(audioContext.destination);
        }
        audio.onloadedmetadata = () => { if (active) refresh(); };
        audio.onerror = () => {
          failed.current.add(audio);
          report.current("Preview audio ကို ဖွင့်မရပါ။ Export တွင် audio ကို ထပ်စစ်ပါ။");
        };
        tracks.current.push({ audio, music: isMusic, gain });
        refresh();
      }).catch((error: unknown) => {
        if (active) report.current(`Preview audio ကို ဖတ်မရပါ။ ${error instanceof Error ? error.message : String(error)}`);
      });
    }
    return () => {
      active = false;
      tracks.current.forEach(({ audio }) => { audio.pause(); audio.onloadedmetadata = null; audio.onerror = null; audio.removeAttribute("src"); audio.load(); });
      tracks.current = [];
      context.current = null;
      if (audioContext) void audioContext.close();
    };
  }, [music, voice]);

  useEffect(() => {
    if (playing && context.current?.state === "suspended") void context.current.resume().catch(() => report.current("Preview audio ကို ဖွင့်မရပါ။ Browser audio permission စစ်ပါ။"));
    for (const { audio, music: isMusic, gain } of tracks.current) {
      if (!playing) failed.current.delete(audio);
      if (failed.current.has(audio)) continue;
      const volume = isMusic ? musicVolume : voiceVolume;
      setVolume(audio, gain, volume);
      if (time === null || (!isMusic && Number.isFinite(audio.duration) && time >= audio.duration)) {
        audio.pause();
        continue;
      }
      const position = isMusic && Number.isFinite(audio.duration) && audio.duration > 0 ? time % audio.duration : time;
      if (Math.abs(audio.currentTime - position) > (playing ? 0.12 : 0.01)) seekAudio(audio, position);
      if (!playing) audio.pause();
      else if (audio.paused) void audio.play().catch(() => {
        if (!tracks.current.some((track) => track.audio === audio)) return;
        failed.current.add(audio);
        report.current("Preview audio ကို ဖွင့်မရပါ။ Browser audio permission စစ်ပါ။");
      });
    }
  }, [music, voice, musicVolume, voiceVolume, playing, time, revision]);
}
