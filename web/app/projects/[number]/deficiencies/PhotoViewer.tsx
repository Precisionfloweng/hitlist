"use client";
import { useEffect, useState } from "react";

export type Viewing = { title: string; text: string; index: number; photos: { src: string; captured: string }[] };

/** Full-size photo over the page: arrows (or ← →) for the item's other photos, Esc or tap outside to close. */
export default function PhotoViewer({ v, onClose }: { v: Viewing; onClose: () => void }) {
  const [i, setI] = useState(v.index);
  const n = v.photos.length;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") setI((x) => (x + 1) % n);
      if (e.key === "ArrowLeft") setI((x) => (x - 1 + n) % n);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [n, onClose]);
  const p = v.photos[i];
  return (
    <div className="pv-back" role="dialog" aria-modal="true" aria-label={v.title} onClick={onClose}>
      <div className="pv-box" onClick={(e) => e.stopPropagation()}>
        <div className="pv-head">
          <b>{v.title}</b>
          <button type="button" className="linkish" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="pv-img">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={p.src} alt={`Photo ${i + 1} of ${n}`} />
          {n > 1 && <>
            <button type="button" className="pv-nav pv-prev" onClick={() => setI((i - 1 + n) % n)} aria-label="Previous photo">‹</button>
            <button type="button" className="pv-nav pv-next" onClick={() => setI((i + 1) % n)} aria-label="Next photo">›</button>
          </>}
        </div>
        <div className="pv-foot muted">{n > 1 ? `Photo ${i + 1} of ${n}` : "Photo"}{p.captured ? ` · Captured ${p.captured}` : ""}</div>
        <div className="pv-text">{v.text}</div>
      </div>
    </div>
  );
}
