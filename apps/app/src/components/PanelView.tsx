import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BackIcon, CloseIcon, FitIcon, ForwardIcon, MinusIcon, PlusIcon } from '../icons';
import type { Rect } from '../lib/panels';
import { attachPinch } from '../lib/pinch';
import { MAX, placePanel, settleZoom, stepZoom } from '../lib/zoom';

const PAD = 12;
const BAR = 80;
const WHOLE = { z: 1, x: 0, y: 0 };

/**
 * Panel by panel reading for comic pages: the page fills the screen zoomed onto one panel, the rest dimmed, and moves
 * to the next panel with a short glide. Tap the right side or swipe left for the next panel, the left side or swipe
 * right for the previous one. Past the last panel the reader turns the page (onPastEnd).
 *
 * Pinch zooms in on the panel or out to the whole page, and one finger moves a panel that is zoomed in.
 *
 * It must never blink. With `from` (where the page is on screen) it opens by zooming in from there, `still` (the page as
 * already drawn) shows until the sharp picture `src` has loaded over it, and a new page fades in over the one before.
 */
export function PanelView({
  id,
  src,
  still,
  from,
  leaving = null,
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
  /** Closing: where the page is on screen now, to glide back to. */
  leaving?: { left: number; top: number; width: number } | null;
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
  // Zoom on top of the panel's own fit, and where the panel's corner should be. `live`: fingers are on it, so no gliding.
  const [view, setView] = useState(WHOLE);
  const [live, setLive] = useState(false);
  const pan = useRef<{ x: number; y: number; from: { x: number; y: number }; moved: boolean } | null>(null);
  const touch = useRef<{ x: number; y: number; t: number } | null>(null);

  // A new page (the reader turned it): start at the panel asked for, and keep the old page below until the new one has faded in.
  const last = useRef<PictureProps & { id: string | number }>(null);
  const [page, setPage] = useState(id);
  const [gone, setGone] = useState<(PictureProps & { id: string | number }) | null>(null);
  if (page !== id) {
    setPage(id);
    setI(start);
    setView(WHOLE);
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
    el.focus(); // The dialog itself, so no button starts out with a ring round it.
    return () => ro.disconnect();
  }, []);

  const step = (dir: 1 | -1) => {
    const n = i + dir;
    if (n < 0 || n >= panels.length) onPastEnd(dir);
    else {
      setI(n);
      setView(WHOLE);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (leaving) return e.stopPropagation();
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') step(1);
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') step(-1);
      else if (!e.ctrlKey && !e.metaKey && (e.key === '+' || e.key === '=')) zoomTo(stepZoom(view.z, 1));
      else if (!e.ctrlKey && !e.metaKey && e.key === '-') zoomTo(stepZoom(view.z, -1));
      else if (!e.ctrlKey && !e.metaKey && e.key === '0') setView(WHOLE);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    addEventListener('keydown', onKey, true);
    return () => removeEventListener('keydown', onKey, true);
  });

  // Fit the panel (in page pixels) into the screen, leaving room for the bar at the bottom.
  const p = panels[i]!;
  const area = { w: box.w, h: box.h - BAR };
  const s = Math.min((area.w - 2 * PAD) / (p.w * width), (area.h - 2 * PAD) / (p.h * height));
  const page1 = { w: width * s, h: height * s };
  const panel1 = { w: p.w * page1.w, h: p.h * page1.h };
  const min = Math.min(1, (area.w - 2 * PAD) / page1.w, (area.h - 2 * PAD) / page1.h);
  const { z } = view;
  const corner = placePanel(z, view, area, panel1, page1, { x: p.x * page1.w, y: p.y * page1.h }, min);
  const tx = corner.x - p.x * page1.w * z;
  const ty = corner.y - p.y * page1.h * z;
  const frame = { left: corner.x, top: corner.y, width: panel1.w * z, height: panel1.h * z };

  /** Zooms to `next`, with the spot `f` of the panel (fractions) kept at `at`. */
  const zoomAt = (next: number, f: { x: number; y: number }, at: { x: number; y: number }) => {
    const to = Math.min(MAX, Math.max(min, next));
    setView({ z: to, x: at.x - f.x * panel1.w * to, y: at.y - f.y * panel1.h * to });
  };
  const spotAt = (at: { x: number; y: number }) => ({ x: (at.x - frame.left) / frame.width, y: (at.y - frame.top) / frame.height });
  const zoomTo = (next: number) => {
    const middle = { x: area.w / 2, y: area.h / 2 };
    zoomAt(next, spotAt(middle), middle);
  };
  const now = useRef({ z, zoomAt, spotAt });
  now.current = { z, zoomAt, spotAt };
  useEffect(() => {
    let from = 1;
    let spot = { x: 0, y: 0 };
    const el = root.current!;
    // Nothing here scrolls. Without this a quick flick leaves the browser gliding, and it swallows the next tap.
    const still = (e: TouchEvent) => e.cancelable && e.preventDefault();
    el.addEventListener('touchmove', still, { passive: false });
    const unpinch = attachPinch(el, {
      start(at) {
        from = now.current.z;
        spot = now.current.spotAt(at);
        pan.current = null;
        setLive(true);
      },
      move: (scale, at) => now.current.zoomAt(from * scale, spot, at),
      end(scale, at) {
        now.current.zoomAt(settleZoom(from * scale), spot, at);
        setLive(false);
      },
    });
    return () => {
      unpinch();
      el.removeEventListener('touchmove', still);
    };
  }, []);

  const onPage = entering ? from : leaving;
  const transform = onPage ? `translate(${onPage.left}px, ${onPage.top}px) scale(${onPage.width / width})` : `translate(${tx}px, ${ty}px) scale(${s * z})`;
  const picture = { id, src, still, width, height, transform };
  useEffect(() => void (last.current = picture));

  return (
    <div
      className="panelview"
      data-from={Boolean(from)}
      data-live={live}
      data-out={z < 1}
      data-leaving={Boolean(leaving)}
      ref={root}
      tabIndex={-1}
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
        if (z > 1) return; // Zoomed in, a finger moves the panel.
        if (!a || !t || Date.now() - a.t > 600) return;
        const dx = t.clientX - a.x;
        if (Math.abs(dx) > 50 && Math.abs(dx) > 2 * Math.abs(t.clientY - a.y)) {
          if (e.cancelable) e.preventDefault(); // No click after a swipe.
          step(dx < 0 ? 1 : -1);
        }
      }}
      onPointerDown={(e) => {
        pan.current = z > 1 && e.isPrimary && !(e.target as HTMLElement).closest('.pvbar') ? { x: e.clientX, y: e.clientY, from: corner, moved: false } : null;
      }}
      onPointerMove={(e) => {
        const a = pan.current;
        if (!a || !e.isPrimary || !e.buttons) return;
        const dx = e.clientX - a.x;
        const dy = e.clientY - a.y;
        if (!a.moved && Math.hypot(dx, dy) < 6) return;
        if (!a.moved) setLive(true);
        a.moved = true;
        setView({ z, x: a.from.x + dx, y: a.from.y + dy });
      }}
      onPointerUp={() => pan.current?.moved && setLive(false)}
      onPointerCancel={() => pan.current?.moved && setLive(false)}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('.pvbar')) return;
        if (pan.current?.moved) return; // The end of a drag, not a tap.
        step(e.clientX < box.w * 0.3 ? -1 : 1);
      }}
    >
      {(gone ? [gone, picture] : [picture]).map(({ id, ...p }, n) => (
        <Picture key={id} {...p} over={n > 0} />
      ))}
      <div className="pvframe" style={frame} aria-hidden="true" />
      {live && (
        <div className="zoomtag" role="status">
          {Math.round(z * 100)}%
        </div>
      )}
      {/* The same bar, in the same place, as the page number of the PDF reader below. */}
      <div className="pfoot">
        <div className="pager pvbar">
          <i className="beam" aria-hidden="true" />
          <button className="icon round before" type="button" aria-label="Back to full page" title="Back to full page" onClick={onClose}>
            <CloseIcon />
          </button>
          <button className="icon" type="button" aria-label="Previous panel" onClick={() => step(-1)}>
            <BackIcon />
          </button>
          <span className="pvcount" aria-live="polite">
            <span className="sr">Panel </span>
            <b>{i + 1}</b> / {panels.length}
          </span>
          <button className="icon" type="button" aria-label="Next panel" onClick={() => step(1)}>
            <ForwardIcon />
          </button>
          <div className="zoom hide">
            <button className="icon" type="button" aria-label="Zoom out" disabled={z <= min + 0.001} onClick={() => zoomTo(stepZoom(z, -1))}>
              <MinusIcon />
            </button>
            <span aria-live="polite">{Math.round(z * 100)}%</span>
            <button className="icon" type="button" aria-label="Zoom in" disabled={z >= MAX} onClick={() => zoomTo(stepZoom(z, 1))}>
              <PlusIcon />
            </button>
          </div>
          {z !== 1 && (
            <button className="icon round" type="button" aria-label="Reset zoom" title="Reset zoom" onClick={() => setView(WHOLE)}>
              <FitIcon />
            </button>
          )}
        </div>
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
