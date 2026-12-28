export type Side = 'left' | 'right';

const root = document.documentElement;
const still = matchMedia('(prefers-reduced-motion: reduce)');
let last: ViewTransition | null = null;

/** Browsers without view transitions keep the plain slide, and people who ask for less motion get neither. */
export const canFlip = () => 'startViewTransition' in document && !still.matches;
export const canSlide = () => !canFlip() && !still.matches;

/**
 * Turns a page like a leaf of paper. The browser takes a picture of `el`, `swap` puts the new page in place (false: there
 * was no page to turn to), and the picture turns on its hinge. Going on, the old page lifts away; going back, the page before comes down.
 * `hinge` is the bound edge, `at` its distance from the left of `el`, `paper` a colour for pages that are see-through.
 */
export async function flip(el: HTMLElement, o: { on: boolean; hinge: Side; at?: string; paper?: string }, swap: () => unknown): Promise<void> {
  if (!canFlip()) return void (await swap());
  el.style.viewTransitionName = 'page';
  root.dataset.flip = `${o.on ? 'on' : 'back'}-${o.hinge}`;
  root.style.setProperty('--hinge', o.at ?? (o.hinge === 'left' ? '0%' : '100%'));
  root.style.setProperty('--far', `${Math.max(1800, el.clientWidth * 2.5)}px`); // A wide page seen from close by would bend too much.
  root.style.setProperty('--leaf', o.paper ?? 'transparent');
  const t = document.startViewTransition(async () => {
    if ((await swap()) === false) t.skipTransition();
  });
  last = t;
  t.ready.catch(() => {}); // Skipped: a newer turn took over, or the tab is hidden. The page itself is still swapped.
  void t.finished
    .catch(() => {})
    .then(() => {
      if (last !== t) return;
      el.style.viewTransitionName = '';
      delete root.dataset.flip;
    });
  await t.updateCallbackDone;
}

/**
 * One finger moved sideways turns the page, once per touch. `ready` says whether a swipe means that right now.
 * It listens first, so the EPUB engine's own finger-drag never starts. `hold` also stops up and down movement.
 */
export function attachSwipe(target: HTMLElement | Window, o: { ready: () => boolean; turn: (side: Side) => void; hold?: boolean }): () => void {
  let from: { x: number; y: number } | null = null;
  let turned = false;
  const onStart = (e: Event) => {
    const t = (e as TouchEvent).touches;
    turned = false;
    from = t.length === 1 && o.ready() ? { x: t[0]!.clientX, y: t[0]!.clientY } : null;
  };
  const onMove = (e: Event) => {
    const t = (e as TouchEvent).touches;
    if (t.length !== 1) from = null;
    if (!from || !o.ready()) return;
    const dx = t[0]!.clientX - from.x;
    const dy = t[0]!.clientY - from.y;
    const sideways = Math.abs(dx) > 1.5 * Math.abs(dy);
    e.stopImmediatePropagation();
    if ((o.hold || sideways) && e.cancelable) e.preventDefault();
    if (turned || !sideways || Math.abs(dx) < 40) return;
    turned = true;
    o.turn(dx < 0 ? 'right' : 'left');
  };
  const onEnd = (e: Event) => {
    if (turned) e.stopImmediatePropagation();
    from = null;
  };
  const opts = { capture: true, passive: false } as const;
  target.addEventListener('touchstart', onStart, opts);
  target.addEventListener('touchmove', onMove, opts);
  target.addEventListener('touchend', onEnd, true);
  return () => {
    target.removeEventListener('touchstart', onStart, true);
    target.removeEventListener('touchmove', onMove, true);
    target.removeEventListener('touchend', onEnd, true);
  };
}
