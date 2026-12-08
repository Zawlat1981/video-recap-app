"use client";

import { useEffect, useRef, useState } from "react";
import type { PhotoSettings } from "./editorDraft";
import { drawPhoto } from "./photoClip";

export function PhotoPreview({ url, photo, width, height, seekTo, speed, autoPlay, colorFilter, onTime, onFinish, onError, onPlayback, onSeekApplied }: {
  url: string; photo: PhotoSettings; width: number; height: number; seekTo: { time: number; id: number } | null; speed: number; autoPlay: boolean; colorFilter: string;
  onTime: (time: number) => void; onFinish: () => void; onError: () => void; onPlayback: (playing: boolean) => void; onSeekApplied: () => void;
}) {
  const { duration, zoom } = photo;
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(autoPlay);
  const position = useRef(0);
  const canvas = useRef<HTMLCanvasElement>(null);
  const callbacks = useRef({ onTime, onFinish, onPlayback, onError, onSeekApplied });
  useEffect(() => { callbacks.current = { onTime, onFinish, onPlayback, onError, onSeekApplied }; }, [onTime, onFinish, onPlayback, onError, onSeekApplied]);
  useEffect(() => { callbacks.current.onPlayback(playing); }, [playing]);
  useEffect(() => {
    let active = true;
    const image = new Image();
    image.onload = () => {
      const context = canvas.current?.getContext("2d");
      if (active && context) drawPhoto(context, image, width, height, photo);
    };
    image.onerror = () => { if (active) callbacks.current.onError(); };
    image.src = url;
    return () => { active = false; };
  }, [url, width, height, photo]);
  useEffect(() => {
    if (!seekTo) return;
    const value = Math.max(0, Math.min(duration, seekTo.time));
    const frame = requestAnimationFrame(() => {
      position.current = value;
      setTime(value);
      setPlaying(false);
      callbacks.current.onTime(value);
      callbacks.current.onSeekApplied();
    });
    return () => cancelAnimationFrame(frame);
  }, [seekTo, duration]);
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
    <canvas ref={canvas} width={width} height={height} aria-label="Photo preview" style={{ filter: colorFilter, transform: `scale(${zoom ? 1 + 0.1 * time / duration : 1})` }} />
    <div className="editor-photo-controls">
      <button type="button" onClick={() => { if (!playing && position.current >= duration) seek(0); setPlaying(!playing); }}>{playing ? "Pause" : "Play"}</button>
      <input aria-label="Photo preview position" type="range" min="0" max={duration} step="0.01" value={time} onChange={(event) => seek(Number(event.target.value))} />
      <span>{time.toFixed(1)} / {duration}s</span>
    </div>
  </>;
}
