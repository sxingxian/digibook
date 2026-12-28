import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BackIcon, CloseIcon, ForwardIcon } from '../icons';
import type { Rect } from '../lib/panels';

/**
 * Panel by panel reading for comic pages: the page fills the screen zoomed onto one panel, the rest dimmed, and moves
 * to the next panel with a short glide. Tap the right side or swipe left for the next panel, the left side or swipe
 * right for the previous one. Past the last panel the reader turns the page (onPastEnd).
 *
 * It must never blink. With `from` (where the page is on screen) it opens by zooming in from there, `still` (the page as
 * already drawn) shows until the sharp picture `src` has loaded over it, and a new page fades in over the one before.
 */
export function PanelView({
  id,
  src,
  still,
  from,
  width,
  height,
  panels,
  start,
  onClose,
  onPastEnd,
}: {
  /** Changes with every page shown. */
  id: string | number;
  src: string | null;
  still?: HTMLCanvasElement;
  from?: { left: number; top: number; width: number };
  width: number;
  height: number;
  panels: Rect[];
  start: number;
  onClose: () => void;
  onPastEnd: (dir: 1 | -1) => void;
}) {
  const [at, setI] = useState(start);
  const i = Math.min(Math.max(0, at), panels.length - 1);
  const [box, setBox] = useState({ w: innerWidth, h: innerHeight });
  const root = useRef<HTMLDivElement>(null);
  const touch = useRef<{ x: number; y: number; t: number } | null>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);

  // A new page (the reader turned it): start at the panel asked for, and keep the old page below until the new one has faded in.
  const last = useRef<PictureProps & { id: string | number }>(null);
  const [page, setPage] = useState(id);
  const [gone, setGone] = useState<(PictureProps & { id: string | number }) | null>(null);
  if (page !== id) {
    setPage(id);
    setI(start);
    setGone(last.current);
  }
  useEffect(() => {
    if (!gone) return;
    const t = setTimeout(() => setGone(null), 260);
    return () => clearTimeout(t);
  }, [gone]);

  const [entering, setEntering] = useState(Boolean(from));
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = () => setBox((b) => (b.w === el.clientWidth && b.h === el.clientHeight ? b : { w: el.clientWidth, h: el.clientHeight }));
    measure(); // Also makes the browser see the page where it was, so it glides from there.
    setEntering(false);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    closeBtn.current?.focus();
    return () => ro.disconnect();
  }, []);

  const step = (dir: 1 | -1) => {
    const n = i + dir;
    if (n < 0 || n >= panels.length) onPastEnd(dir);
    else setI(n);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') step(1);
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') step(-1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    addEventListener('keydown', onKey, true);
    return () => removeEventListener('keydown', onKey, true);
  });

  // Fit the panel (in page pixels) into the screen, leaving room for the bar at the bottom.
  const p = panels[i]!;
  const pad = 12;
  const bar = 64;
  const pw = p.w * width;
  const ph = p.h * height;
  const s = Math.min((box.w - 2 * pad) / pw, (box.h - bar - 2 * pad) / ph);
  const tx = (box.w - pw * s) / 2 - p.x * width * s;
  const ty = (box.h - bar - ph * s) / 2 - p.y * height * s;
  const frame = { left: (box.w - pw * s) / 2, top: (box.h - bar - ph * s) / 2, width: pw * s, height: ph * s };

  const transform = entering && from ? `translate(${from.left}px, ${from.top}px) scale(${from.width / width})` : `translate(${tx}px, ${ty}px) scale(${s})`;
  const picture = { id, src, still, width, height, transform };
  useEffect(() => void (last.current = picture));

  return (
    <div
      className="panelview"
      data-from={Boolean(from)}
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label={`Panel ${i + 1} of ${panels.length}`}
      onTouchStart={(e) => {
        const t = e.touches[0];
        touch.current = e.touches.length === 1 && t ? { x: t.clientX, y: t.clientY, t: Date.now() } : null;
      }}
      onTouchEnd={(e) => {
        const a = touch.current;
        const t = e.changedTouches[0];
        touch.current = null;
        if (!a || !t || Date.now() - a.t > 600) return;
        const dx = t.clientX - a.x;
        if (Math.abs(dx) > 50 && Math.abs(dx) > 2 * Math.abs(t.clientY - a.y)) {
          if (e.cancelable) e.preventDefault(); // No click after a swipe.
          step(dx < 0 ? 1 : -1);
        }
      }}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('.pvbar')) return;
        step(e.clientX < box.w * 0.3 ? -1 : 1);
      }}
    >
      {(gone ? [gone, picture] : [picture]).map(({ id, ...p }, n) => (
        <Picture key={id} {...p} over={n > 0} />
      ))}
      <div className="pvframe" style={frame} aria-hidden="true" />
      <div className="pvbar">
        <button className="icon" type="button" aria-label="Previous panel" onClick={() => step(-1)}>
          <BackIcon />
        </button>
        <span aria-live="polite">
          Panel {i + 1} of {panels.length}
        </span>
        <button className="icon" type="button" aria-label="Next panel" onClick={() => step(1)}>
          <ForwardIcon />
        </button>
        <span className="sp" />
        <button className="btn" type="button" ref={closeBtn} onClick={onClose}>
          <CloseIcon />
          Full page
        </button>
      </div>
    </div>
  );
}

interface PictureProps {
  src: string | null;
  still?: HTMLCanvasElement;
  width: number;
  height: number;
  transform: string;
  over?: boolean;
}

function Picture({ src, still, width, height, transform, over }: PictureProps) {
  const copy = useRef<HTMLCanvasElement>(null);
  // Before the first paint, so there is a page to see from the start.
  useLayoutEffect(() => {
    const c = copy.current;
    if (!c || !still) return;
    c.width = still.width;
    c.height = still.height;
    c.getContext('2d')?.drawImage(still, 0, 0);
    return () => void (c.width = c.height = 0);
  }, [still]);
  return (
    <div className="pvpage" data-over={over} style={{ width, height, transform }}>
      {still && <canvas ref={copy} />}
      {src && <img src={src} alt="" draggable={false} />}
    </div>
  );
}
