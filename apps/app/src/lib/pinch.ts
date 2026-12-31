import { followTouch } from './touch';

/**
 * Pinch to zoom inside a reader, instead of the browser zooming the whole app. Two fingers on a touch screen, or a
 * trackpad pinch / Ctrl + scroll wheel on a computer. Works on an element or on a book page's own document (EPUB
 * sections live in frames). The reader decides what zoom means: page size for a PDF, text size for an EPUB.
 */
export interface PinchHandlers {
  /** When a pinch begins, with the point between the fingers. */
  start?(at: { x: number; y: number }): void;
  /** While pinching: the scale since the pinch began (1 = unchanged) and the point between the fingers. */
  move(scale: number, at: { x: number; y: number }): void;
  /** When the pinch ends, with the final scale. */
  end(scale: number, at: { x: number; y: number }): void;
}

const gap = (t: TouchList) => Math.hypot(t[0]!.clientX - t[1]!.clientX, t[0]!.clientY - t[1]!.clientY);
const mid = (t: TouchList) => ({ x: (t[0]!.clientX + t[1]!.clientX) / 2, y: (t[0]!.clientY + t[1]!.clientY) / 2 });

/** Starts listening; returns a function that stops. `toPage` maps a point in a frame to the page, when needed. */
export function attachPinch(target: HTMLElement | Document, h: PinchHandlers, toPage: (p: { x: number; y: number }) => { x: number; y: number } = (p) => p): () => void {
  let start = 0;
  let scale = 1;
  let at = { x: 0, y: 0 };
  let wheelTimer = 0;

  const onStart = (e: Event) => {
    const t = (e as TouchEvent).touches;
    followTouch(e, onMove, onEnd);
    if (t.length !== 2) return;
    start = gap(t);
    scale = 1;
    at = toPage(mid(t));
    h.start?.(at);
  };
  const onMove = (e: Event) => {
    const t = (e as TouchEvent).touches;
    if (t.length !== 2 || !start) return;
    if (e.cancelable) e.preventDefault(); // The browser must not zoom the app as well.
    scale = gap(t) / start;
    at = toPage(mid(t));
    h.move(scale, at);
  };
  const onEnd = (e: Event) => {
    if (!start || (e as TouchEvent).touches.length >= 2) return;
    start = 0;
    h.end(scale, at);
  };
  // Trackpad pinches arrive as wheel events with ctrlKey set, as does Ctrl + scroll wheel.
  const onWheel = (e: Event) => {
    const w = e as WheelEvent;
    if (!w.ctrlKey) return;
    w.preventDefault();
    at = toPage({ x: w.clientX, y: w.clientY });
    if (!wheelTimer) {
      scale = 1;
      h.start?.(at);
    }
    scale = Math.min(8, Math.max(0.125, scale * Math.exp(-w.deltaY * 0.01)));
    h.move(scale, at);
    clearTimeout(wheelTimer);
    wheelTimer = window.setTimeout(() => {
      wheelTimer = 0;
      h.end(scale, at);
    }, 180);
  };

  const opts = { passive: false } as const;
  target.addEventListener('touchstart', onStart, opts);
  target.addEventListener('touchmove', onMove, opts);
  target.addEventListener('touchend', onEnd);
  target.addEventListener('touchcancel', onEnd);
  target.addEventListener('wheel', onWheel, opts);
  return () => {
    clearTimeout(wheelTimer);
    target.removeEventListener('touchstart', onStart);
    target.removeEventListener('touchmove', onMove);
    target.removeEventListener('touchend', onEnd);
    target.removeEventListener('touchcancel', onEnd);
    target.removeEventListener('wheel', onWheel);
  };
}
