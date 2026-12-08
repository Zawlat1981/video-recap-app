"use client";

import { useState } from "react";
import type { Caption } from "./editorDraft";

export function CaptionReviewCard({ caption, initialText, index, active, selected, onSelect, onTextChange, onSave, onJump, onRemove }: {
  caption: Caption; index: number; active: boolean; selected: boolean;
  initialText: string;
  onSelect: () => void; onTextChange: (text: string) => void; onSave: (text: string, start: number, end: number) => void; onJump: () => void; onRemove: () => void;
}) {
  const [text, setText] = useState(initialText);
  const [start, setStart] = useState(String(caption.start));
  const [end, setEnd] = useState(String(caption.end));
  const [error, setError] = useState("");
  return <li className={`editor-caption-card${active ? " active" : ""}`}>
    <button type="button" className="editor-secondary" aria-pressed={selected} onClick={onSelect}>Subtitle {index + 1}{active ? " · Playing" : ""}</button>
    <label>Text<textarea value={text} onFocus={onSelect} onChange={(event) => { setText(event.target.value); onTextChange(event.target.value); }} rows={2} /></label>
    <div className="editor-field-grid">
      <label>Start (s)<input type="number" min="0" step="0.1" value={start} onChange={(event) => setStart(event.target.value)} /></label>
      <label>End (s)<input type="number" min="0" step="0.1" value={end} onChange={(event) => setEnd(event.target.value)} /></label>
    </div>
    {error && <span role="alert">{error}</span>}
    <div className="editor-actions">
      <button type="button" className="editor-primary" onClick={() => {
        const from = Number(start), to = Number(end);
        if (!text.trim() || !start.trim() || !end.trim() || !Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to <= from) {
          setError("Enter text and valid start/end times."); return;
        }
        setError(""); onSave(text, from, to);
      }}>Save (ပြင်ဆင်မှုသိမ်းမည်)</button>
      <button type="button" className="editor-secondary" onClick={onJump}>▶ Jump</button>
      <button type="button" className="editor-secondary" onClick={onRemove} aria-label={`Remove subtitle ${index + 1}`}>Remove</button>
    </div>
  </li>;
}
