import { followTouch } from './touch';
import { drawCurl, fold, type Paper, type Point } from '@digibook/ui/curl';

export type Side = 'left' | 'right';

/** A finger on its way: how far it has moved, and once it lets go, whether the page turns or falls back. */
export interface Drag {
  dx: number;
  dy: number;
  top: boolean;
  turn?: boolean;
  /** The touched document has gone (a new chapter replaced it), so no more of this finger will be heard. */
  lost(): boolean;
}

const root = document.documentElement;
const still = matchMedia('(prefers-reduced-motion: reduce)');

/** Browsers without view transitions keep the plain slide, and people who ask for less motion get neither. */
export const canFlip = () => 'startViewTransition' in document && !still.matches;
export const canSlide = () => !canFlip() && !still.matches;

let current: { held: boolean; stop(): void } | null = null;
/** A page is under a finger, or falling back: nothing else may turn until it lies flat. */
export const holding = () => Boolean(current?.held);
export const stopFlip = () => current?.stop();

/** While a page turns, the browser gives touches on it (and on the bar over it) to whatever lies around it. */
export const touches = (el: Element, e: Event) => (e.target as Node).contains(el) || el.contains(e.target as Node);

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

const inOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (2 - 2 * t) ** 3 / 2);
const out = (t: number) => 1 - (1 - t) ** 3;

/**
 * Turns a page like paper: the free corner is lifted, the sheet curls over and the next page shows below it. The browser
 * takes a picture of `el` and `swap` puts the new page in place (false: there was none). Going on, the old page curls away;
 * going back, the page before comes down again. With a `drag` the paper follows the finger, and `undo` puts the old page
 * back if it is let go too early. Resolves when the page lies flat.
 */
export async function flip(
  el: HTMLElement,
  o: { on: boolean; hinge: Side; paper: () => Paper; seeThrough?: boolean; drag?: Drag | null; undo?: () => unknown },
  swap: () => unknown,
): Promise<void> {
  if (!canFlip()) return void (await swap());
  current?.stop();
  const { on, drag } = o;
  const mirrored = o.hinge === 'right';
  const area = el.getBoundingClientRect();
  let sheet = on ? o.paper() : null;
  const dpr = Math.min(2, devicePixelRatio);
  const curl = document.createElement('canvas');
  curl.className = 'curl';
  curl.width = Math.round(area.width * dpr);
  curl.height = Math.round(area.height * dpr);
  curl.style.cssText = `left:${area.left}px;top:${area.top}px;width:${area.width}px;height:${area.height}px`;

  el.style.viewTransitionName = 'page';
  root.dataset.flip = on ? 'on' : 'back';
  root.style.setProperty('--leaf', o.seeThrough ? sheet?.color ?? o.paper().color : 'transparent');
  let frame = 0;
  let over = false;
  let cut: Animation | null = null;
  const t = document.startViewTransition(async () => {
    if ((await swap()) === false) return t.skipTransition();
    sheet ??= o.paper();
    document.body.append(curl);
  });
  const me = { held: Boolean(drag), stop: () => t.skipTransition() };
  current = me;
  // A button over the page, tapped while it turns: finish the turn, then press it.
  const onClick = (e: MouseEvent) => {
    if (!(e.target as Node).contains(el) || me.held) return;
    t.skipTransition();
    void done.then(() => requestAnimationFrame(() => document.elementFromPoint(e.clientX, e.clientY)?.closest('button')?.click()));
  };
  root.addEventListener('click', onClick);
  const done = t.finished
    .catch(() => {})
    .then(() => {
      over = true;
      root.removeEventListener('click', onClick);
      cancelAnimationFrame(frame);
      cut?.cancel(); // Or it would cut the next turn's picture too.
      curl.remove();
      curl.width = curl.height = 0;
      if (current !== me) return;
      current = null;
      el.style.viewTransitionName = '';
      delete root.dataset.flip;
    });
  // Not ready: a newer turn took over, the tab is hidden, or there was no page. The page itself is in place all the same.
  if (!(await t.ready.then(() => true, () => false)) || !sheet) return done;

  const s = sheet;
  const g = curl.getContext('2d')!;
  const clip = (cut = root.animate([{ clipPath: 'none' }, { clipPath: 'none' }], { pseudoElement: `::view-transition-${on ? 'old' : 'new'}(page)`, duration: 1000, fill: 'both' }));
  clip.pause(); // Also keeps the transition open for as long as the finger is down.

  const base = on ? 0 : 1;
  const top = drag?.top ?? false;
  const y0 = top ? 0 : s.h;
  let p = base;
  let pull = 0; // Extra height from the finger's own up and down movement.
  let last = performance.now();
  let release: { at: number; p: number; to: number; pull: number; ms: number; ease: (t: number) => number } | null = drag ? null : { at: last, p, to: 1 - base, pull, ms: 640, ease: inOut };

  const draw = () => {
    const lift = Math.sin(Math.PI * p) * 0.17 * s.h;
    const f = fold(s.w, s.h, p, y0, y0 + (top ? lift : -lift) + pull);
    const at = ([x, y]: Point) => `${(mirrored ? area.width - s.x - x : s.x + x).toFixed(1)}px ${(s.y + y).toFixed(1)}px`;
    const clipPath = f.kept.length > 2 ? `polygon(${f.kept.map(at).join(',')})` : 'inset(50%)';
    (clip.effect as KeyframeEffect).setKeyframes([{ clipPath }, { clipPath }]);
    drawCurl(g, f, s, mirrored, area.width, dpr);
  };
  const step = async (now: number) => {
    if (over) return;
    if (!release && drag) {
      if (drag.turn === undefined && drag.lost()) drag.turn = true;
      const k = 1 - Math.exp(-Math.max(0, now - last) / 30); // Catches up smoothly with a finger that had a head start.
      p += (clamp(base - (mirrored ? -drag.dx : drag.dx) / s.w, 0, 1) - p) * k;
      pull += (clamp(drag.dy * 0.6, -s.h / 3, s.h / 3) * Math.sin(Math.PI * p) - pull) * k;
      if (drag.turn !== undefined) {
        const to = drag.turn ? 1 - base : base;
        me.held = !drag.turn;
        release = { at: now, p, to, pull, ms: 200 + 340 * Math.abs(to - p), ease: out };
      }
    } else if (release) {
      const e = release.ease(clamp((now - release.at) / release.ms, 0, 1));
      p = release.p + (release.to - release.p) * e;
      pull = release.pull * (1 - e);
    }
    last = now;
    draw();
    if (release && now - release.at >= release.ms) {
      if (drag?.turn === false) await o.undo?.();
      return t.skipTransition();
    }
    frame = requestAnimationFrame(step);
  };
  draw();
  frame = requestAnimationFrame(step);
  return done;
}

/**
 * One finger moved sideways takes hold of the page. `ready` says whether that is what a swipe means right now.
 * It listens first, so the EPUB engine's own finger-drag never starts. `hold` also stops up and down movement.
 */
export function attachDrag(target: Window, o: { ready: (e: Event) => boolean; turn: (side: Side, drag: Drag) => void; hold?: boolean }): () => void {
  let from: { x: number; y: number } | null = null;
  let drag: Drag | null = null;
  let way = 1;
  let speed = 0;
  let at = 0;
  // Screen positions, because a book's own frame moves when its page changes.
  const onStart = (e: Event) => {
    const t = (e as TouchEvent).touches;
    if (drag) return end(e);
    from = t.length === 1 && o.ready(e) && !holding() ? { x: t[0]!.screenX, y: t[0]!.screenY } : null;
    speed = 0;
    at = e.timeStamp;
    if (from) followTouch(e, onMove, end);
  };
  const onMove = (e: Event) => {
    const t = (e as TouchEvent).touches;
    if (!from || (!drag && (t.length !== 1 || !o.ready(e)))) return void (from = drag ? from : null);
    const dx = t[0]!.screenX - from.x;
    const dy = t[0]!.screenY - from.y;
    const sideways = Math.abs(dx) > 1.5 * Math.abs(dy);
    e.stopImmediatePropagation();
    if ((o.hold || sideways || drag) && e.cancelable) e.preventDefault();
    if (drag) {
      speed = 0.6 * ((dx - drag.dx) / Math.max(1, e.timeStamp - at)) + 0.4 * speed;
      at = e.timeStamp;
      drag.dx = dx;
      drag.dy = dy;
      return;
    }
    if (!sideways || Math.abs(dx) < (canFlip() ? 8 : 40)) return;
    speed = dx / Math.max(1, e.timeStamp - at);
    at = e.timeStamp;
    drag = { dx, dy, top: from.y < screen.height * 0.4, lost: () => target.closed };
    way = Math.sign(dx);
    o.turn(dx < 0 ? 'right' : 'left', drag);
  };
  const end = (e: Event) => {
    if (drag) {
      e.stopImmediatePropagation();
      // The direction it began in is the way the page goes: far enough, or flicked. A flick back lets it fall.
      const v = e.timeStamp - at > 80 ? 0 : speed * way;
      drag.turn = v > 0.3 || (v > -0.3 && drag.dx * way > innerWidth * 0.3);
    }
    from = drag = null;
  };
  const opts = { capture: true, passive: false } as const;
  target.addEventListener('touchstart', onStart, opts);
  target.addEventListener('touchmove', onMove, opts);
  target.addEventListener('touchend', end, true);
  target.addEventListener('touchcancel', end, true);
  return () => {
    target.removeEventListener('touchstart', onStart, true);
    target.removeEventListener('touchmove', onMove, true);
    target.removeEventListener('touchend', end, true);
    target.removeEventListener('touchcancel', end, true);
  };
}
