"use client";

import { useRef } from "react";
import type { Watermark, WatermarkCorner } from "./watermark";

const corners: [WatermarkCorner, string][] = [
  ["top-left", "Top-Left"], ["top-right", "Top-Right"],
  ["bottom-left", "Bottom-Left"], ["bottom-right", "Bottom-Right"],
];

export function WatermarkControls({ logo, loading, onFile, onUpdate, onRemove }: {
  logo: Watermark | null;
  loading: boolean;
  onFile: (file: File) => void;
  onUpdate: (update: Partial<Watermark>) => void;
  onRemove: () => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  return <section className="editor-watermark">
    <strong>Channel Logo / Watermark (လိုဂိုထည့်သွင်းရန်)</strong>
    <input ref={picker} type="file" accept="image/png,image/jpeg,.png,.jpg,.jpeg" hidden disabled={loading} onChange={(event) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (file) onFile(file);
    }} />
    {!logo ? <button className="editor-secondary" type="button" disabled={loading} onClick={() => picker.current?.click()}>🖼️ + Add Logo (PNG/JPG)</button> :
      <>
        <div className="editor-watermark-picker">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={logo.dataUrl} alt="Channel logo thumbnail" />
          <div className="editor-actions">
            <button className="editor-secondary" type="button" disabled={loading} onClick={() => picker.current?.click()}>🔄 Change Logo (လိုဂိုပြောင်းရန်)</button>
            <button className="editor-secondary" type="button" disabled={loading} onClick={onRemove}>🗑️ Remove Logo (လိုဂိုဖျက်ရန်)</button>
          </div>
        </div>
        <div className="editor-actions" role="group" aria-label="Logo corner">
          {corners.map(([value, label]) => <button key={value} type="button" className={logo.corner === value ? "editor-primary" : "editor-secondary"} aria-pressed={logo.corner === value} disabled={loading} onClick={() => onUpdate({ corner: value })}>{label}</button>)}
        </div>
        <div className="editor-field-grid">
          <label>Horizontal margin ({logo.marginX}%)<input type="range" min="0" max="30" value={logo.marginX} disabled={loading} onChange={(event) => onUpdate({ marginX: Number(event.target.value) })} /></label>
          <label>Vertical margin ({logo.marginY}%)<input type="range" min="0" max="30" value={logo.marginY} disabled={loading} onChange={(event) => onUpdate({ marginY: Number(event.target.value) })} /></label>
          <label>Logo size ({logo.size}%)<input type="range" min="5" max="35" value={logo.size} disabled={loading} onChange={(event) => onUpdate({ size: Number(event.target.value) })} /></label>
          <label>Logo opacity ({logo.opacity}%)<input type="range" min="20" max="100" value={logo.opacity} disabled={loading} onChange={(event) => onUpdate({ opacity: Number(event.target.value) })} /></label>
        </div>
      </>}
    {loading && <span role="status">Logo ကို ပြင်ဆင်နေပါတယ်…</span>}
  </section>;
}
