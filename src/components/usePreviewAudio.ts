import { useEffect, useRef } from "react";

function seekAudio(audio: HTMLAudioElement, time: number) {
  audio.currentTime = time;
}

export function usePreviewAudio(music: File | null, voice: Blob | null, playing: boolean, time: number | null, onError: (message: string) => void) {
  const tracks = useRef<HTMLAudioElement[]>([]);
  const report = useRef(onError);
  const failed = useRef(new WeakSet<HTMLAudioElement>());
  useEffect(() => { report.current = onError; }, [onError]);

  useEffect(() => {
    const urls: string[] = [];
    tracks.current = [music, voice].filter((file): file is Blob => !!file).map((file) => {
      const url = URL.createObjectURL(file);
      urls.push(url);
      const audio = new Audio(url);
      audio.preload = "auto";
      audio.onerror = () => {
        failed.current.add(audio);
        report.current("Preview audio ကို ဖွင့်မရပါ။ Export တွင် audio ကို ထပ်စစ်ပါ။");
      };
      return audio;
    });
    const active = tracks.current;
    return () => {
      active.forEach((audio) => { audio.pause(); audio.removeAttribute("src"); audio.load(); });
      urls.forEach((url) => URL.revokeObjectURL(url));
      tracks.current = [];
    };
  }, [music, voice]);

  useEffect(() => {
    for (const audio of tracks.current) {
      if (failed.current.has(audio)) continue;
      if (time === null || (Number.isFinite(audio.duration) && time >= audio.duration)) {
        audio.pause();
        continue;
      }
      if (Math.abs(audio.currentTime - time) > 0.3) seekAudio(audio, time);
      if (!playing) audio.pause();
      else if (audio.paused) void audio.play().catch(() => {
        failed.current.add(audio);
        report.current("Preview audio ကို ဖွင့်မရပါ။ Browser audio permission စစ်ပါ။");
      });
    }
  }, [music, voice, playing, time]);
}
