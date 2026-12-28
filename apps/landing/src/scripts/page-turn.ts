import { drawCurl, fold } from '@digibook/ui/curl';

/**
 * The demo book: its right page curls like the pages in the reader app (same geometry, same drawing). Drag it left to
 * turn, right to go back, or use the two buttons. On phones only the right-hand page shows.
 */
const PAD = 90; // Room around the book for the lifted corner and its shadow.
const REST = 0.2; // How far the corner is lifted while the book waits for a hand.
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const inOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (2 - 2 * t) ** 3 / 2);

export function mountBook(
  book: HTMLElement,
  buttons: { prev: HTMLButtonElement; next: HTMLButtonElement; at: HTMLElement },
  still: boolean,
) {
  const right = book.querySelector<HTMLElement>('.right')!;
  const left = book.querySelector<HTMLElement>('.left')!;
  const top = right.querySelector<HTMLElement>('.top')!;
  const under = right.querySelector<HTMLElement>('.under')!;
  const texts = [...book.querySelectorAll<HTMLTemplateElement>('template')];
  const curl = book.querySelector('canvas')!;
  const g = curl.getContext('2d')!;
  const last = texts.length / 2 - 1;

  let n = 0; // The opening that lies on top.
  let p = 0; // 0 flat, 1 turned.
  let pull = 0; // Up and down movement of the hand.
  let frame = 0;
  let size = { w: 0, h: 0, x: 0, dpr: 1 };

  const put = (el: HTMLElement, i: number) =>
    el.replaceChildren(...(texts[i] ? [texts[i].content.cloneNode(true)] : []));
  const single = () => left.offsetWidth === 0;
  const layout = () => {
    put(left, 2 * n);
    put(top, 2 * n + 1);
    put(under, 2 * n + 3);
    buttons.prev.disabled = n === 0;
    buttons.next.disabled = n === last;
    buttons.at.textContent = `Page ${2 * n + 2} of ${texts.length}`;
  };
  const measure = () => {
    const b = book.getBoundingClientRect();
    const r = right.getBoundingClientRect();
    const dpr = Math.min(2, devicePixelRatio);
    size = { w: r.width, h: r.height, x: r.left - b.left + PAD, dpr };
    curl.width = Math.round((b.width + 2 * PAD) * dpr);
    curl.height = Math.round((b.height + 2 * PAD) * dpr);
    draw();
  };
  function draw() {
    const { w, h, x, dpr } = size;
    if (!w) return;
    const f = fold(w, h, p, h, h - Math.sin(Math.PI * p) * 0.17 * h + pull);
    top.style.clipPath = f.depth
      ? f.kept.length > 2
        ? `polygon(${f.kept.map(([a, b]) => `${a.toFixed(1)}px ${b.toFixed(1)}px`).join(',')})`
        : 'inset(50%)'
      : '';
    drawCurl(g, f, { x, y: PAD, w, h, color: '#e3eae8' }, false, 0, dpr);
  }
  const rest = () => (n < last ? REST : 0);

  function animate(to: number, ms: number, done?: () => void) {
    cancelAnimationFrame(frame);
    const from = p;
    const fromPull = pull;
    const t0 = performance.now();
    const step = (now: number) => {
      const t = still ? 1 : clamp((now - t0) / ms, 0, 1);
      p = from + (to - from) * inOut(t);
      pull = fromPull * (1 - t);
      draw();
      if (t < 1) frame = requestAnimationFrame(step);
      else done?.();
    };
    step(t0);
  }
  const settle = () => animate(rest(), 420);
  /** The page is over: lay the next opening flat, then lift its corner again. */
  function turned() {
    n++;
    p = pull = 0;
    layout();
    draw();
    if (!still && !single()) left.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' });
    settle();
  }
  function begin(dir: 1 | -1) {
    cancelAnimationFrame(frame);
    if (dir === 1) return;
    // Going back, the page before comes down again from the left.
    n--;
    layout();
    p = 1;
    pull = 0;
    draw();
  }
  const go = (dir: 1 | -1) => {
    if (hand || busy || (dir === 1 ? n === last : n === 0)) return;
    busy = true;
    begin(dir);
    animate(dir === 1 ? 1 : rest(), 700, () => {
      busy = false;
      if (dir === 1) turned();
    });
  };

  let busy = false;
  let hand: { x: number; y: number; p: number; dir: 0 | 1 | -1; v: number; t: number; lx: number } | null = null;
  book.addEventListener('pointerdown', (e) => {
    if (busy || hand || e.button) return;
    hand = { x: e.clientX, y: e.clientY, p, dir: 0, v: 0, t: e.timeStamp, lx: e.clientX };
  });
  book.addEventListener('pointermove', (e) => {
    if (!hand) return;
    const dx = e.clientX - hand.x;
    if (!hand.dir) {
      if (Math.abs(dx) < 5) return;
      const dir = dx < 0 ? 1 : -1;
      if (dir === 1 ? n === last : n === 0) return;
      hand.dir = dir;
      begin(dir);
      hand.p = p;
      book.setPointerCapture(e.pointerId);
      book.classList.add('held');
    }
    hand.v = 0.6 * ((e.clientX - hand.lx) / Math.max(1, e.timeStamp - hand.t)) + 0.4 * hand.v;
    hand.lx = e.clientX;
    hand.t = e.timeStamp;
    p = clamp(hand.p - dx / (size.w * (single() ? 1 : 2)), 0, 1);
    pull = clamp((e.clientY - hand.y) * 0.6, -size.h / 3, size.h / 3) * Math.sin(Math.PI * p);
    draw();
  });
  const drop = (e: PointerEvent) => {
    const a = hand;
    hand = null;
    book.classList.remove('held');
    if (!a?.dir) return;
    // Far enough or flicked, it turns. Let go early and it falls back.
    const moved = (a.x - e.clientX) * a.dir;
    const v = e.timeStamp - a.t > 80 ? 0 : -a.v * a.dir;
    const goes = e.type === 'pointerup' && v > -0.3 && (v > 0.3 || moved > size.w * 0.45);
    const toTurned = a.dir === 1 ? goes : !goes;
    busy = true;
    animate(toTurned ? 1 : rest(), 200 + 340 * Math.abs((toTurned ? 1 : rest()) - p), () => {
      busy = false;
      if (toTurned) turned();
    });
  };
  book.addEventListener('pointerup', drop);
  book.addEventListener('pointercancel', drop);
  buttons.prev.addEventListener('click', () => go(-1));
  buttons.next.addEventListener('click', () => go(1));

  layout();
  new ResizeObserver(measure).observe(book);
  // The corner lifts when the book first comes into view, as a hint that it can be pulled.
  new IntersectionObserver(
    ([e], io) => {
      if (!e?.isIntersecting) return;
      io.disconnect();
      if (!hand && !busy) animate(rest(), 900);
    },
    { threshold: 0.45 },
  ).observe(book);
}
