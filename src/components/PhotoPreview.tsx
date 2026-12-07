"use client";

import { useEffect, useRef, useState } from "react";

export function PhotoPreview({ url, duration, zoom, speed, autoPlay, colorFilter, onTime, onFinish, onError, onPlayback }: {
  url: string; duration: number; zoom: boolean; speed: number; autoPlay: boolean; colorFilter: string;
  onTime: (time: number) => void; onFinish: () => void; onError: () => void; onPlayback: (playing: boolean) => void;
}) {
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(autoPlay);
  const position = useRef(0);
  const callbacks = useRef({ onTime, onFinish, onPlayback });
  useEffect(() => { callbacks.current = { onTime, onFinish, onPlayback }; }, [onTime, onFinish, onPlayback]);
  useEffect(() => { callbacks.current.onPlayback(playing); }, [playing]);
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      position.current = Math.min(duration, position.current + (now - last) / 1000 * speed);
      last = now;
      setTime(position.current);
      callbacks.current.onTime(position.current);
      if (position.current >= duration) {
        setPlaying(false);
        callbacks.current.onFinish();
      } else frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, duration, speed]);

  function seek(value: number) {
    position.current = value;
    setTime(value);
    onTime(value);
  }

  return <>
    {/* A local Blob URL is not handled by Next Image optimization. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={url} alt="Photo preview" onError={() => { setPlaying(false); onError(); }} style={{ filter: colorFilter, transform: `scale(${zoom ? 1 + 0.1 * time / duration : 1})` }} />
    <div className="editor-photo-controls">
      <button type="button" onClick={() => { if (!playing && position.current >= duration) seek(0); setPlaying(!playing); }}>{playing ? "Pause" : "Play"}</button>
      <input aria-label="Photo preview position" type="range" min="0" max={duration} step="0.01" value={time} onChange={(event) => seek(Number(event.target.value))} />
      <span>{time.toFixed(1)} / {duration}s</span>
    </div>
  </>;
}
