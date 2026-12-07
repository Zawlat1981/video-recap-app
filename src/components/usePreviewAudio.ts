import { useEffect, useRef } from "react";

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
  useEffect(() => { report.current = onError; }, [onError]);

  useEffect(() => {
    const urls: string[] = [];
    const audioContext = typeof AudioContext === "undefined" ? null : new AudioContext();
    context.current = audioContext;
    tracks.current = [{ file: music, music: true }, { file: voice, music: false }].filter((item): item is { file: Blob; music: boolean } => !!item.file).map(({ file, music: isMusic }) => {
      const url = URL.createObjectURL(file);
      urls.push(url);
      const audio = new Audio(url);
      audio.preload = "auto";
      audio.loop = isMusic;
      const gain = audioContext?.createGain() ?? null;
      if (gain && audioContext) {
        audioContext.createMediaElementSource(audio).connect(gain);
        gain.connect(audioContext.destination);
      }
      audio.onerror = () => {
        failed.current.add(audio);
        report.current("Preview audio ကို ဖွင့်မရပါ။ Export တွင် audio ကို ထပ်စစ်ပါ။");
      };
      return { audio, music: isMusic, gain };
    });
    const active = tracks.current;
    return () => {
      active.forEach(({ audio }) => { audio.pause(); audio.removeAttribute("src"); audio.load(); });
      urls.forEach((url) => URL.revokeObjectURL(url));
      tracks.current = [];
      context.current = null;
      if (audioContext) void audioContext.close();
    };
  }, [music, voice]);

  useEffect(() => {
    if (playing && context.current?.state === "suspended") void context.current.resume().catch(() => report.current("Preview audio ကို ဖွင့်မရပါ။ Browser audio permission စစ်ပါ။"));
    for (const { audio, music: isMusic, gain } of tracks.current) {
      if (failed.current.has(audio)) continue;
      const volume = isMusic ? musicVolume : voiceVolume;
      setVolume(audio, gain, volume);
      if (time === null || (!isMusic && Number.isFinite(audio.duration) && time >= audio.duration)) {
        audio.pause();
        continue;
      }
      const position = isMusic && Number.isFinite(audio.duration) && audio.duration > 0 ? time % audio.duration : time;
      if (Math.abs(audio.currentTime - position) > (playing ? 0.3 : 0.01)) seekAudio(audio, position);
      if (!playing) audio.pause();
      else if (audio.paused) void audio.play().catch(() => {
        failed.current.add(audio);
        report.current("Preview audio ကို ဖွင့်မရပါ။ Browser audio permission စစ်ပါ။");
      });
    }
  }, [music, voice, musicVolume, voiceVolume, playing, time]);
}
