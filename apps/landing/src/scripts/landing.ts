import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import { mountBook } from './page-turn';
import { PANELS } from './panels';

const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
gsap.registerPlugin(ScrollTrigger);
const $ = <T extends Element = HTMLElement>(q: string, from: ParentNode = document) => from.querySelector<T>(q)!;
const $$ = <T extends Element = HTMLElement>(q: string, from: ParentNode = document) => [
  ...from.querySelectorAll<T>(q),
];

// Smooth scroll (Lenis) driving ScrollTrigger
if (!reduce) {
  const lenis = new Lenis({ lerp: 0.1, anchors: true });
  lenis.on('scroll', ScrollTrigger.update);
  gsap.ticker.add((t) => lenis.raf(t * 1000));
  gsap.ticker.lagSmoothing(0);
}

// The phone's status bar takes the colour of the picked book, like the app.
const tint = () => {
  $<HTMLMetaElement>('meta[name="theme-color"]').content = getComputedStyle($('#top')).getPropertyValue('--g').trim();
};

// Theme toggle (light / dark), remembered in this browser
const tb = document.getElementById('theme')!;
const cur = () => document.documentElement.dataset.theme || 'dark';
const label = () => tb.setAttribute('aria-label', cur() === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
label();
tb.addEventListener('click', () => {
  const t = cur() === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = t;
  try {
    localStorage.setItem('db-theme', t);
  } catch {
    // Private mode: the choice lasts for this page only.
  }
  label();
  tint();
});

// Pricing: plans and words set in the admin portal. The page ships with the default words, so if the API is
// unreachable the section still reads correctly; only the Plus price falls back to a link to the app.
interface Plan {
  code: 'free' | 'plus';
  interval: 'month' | 'year' | null;
  priceMinor: number;
  currency: string;
  ttsCharsMonth: number;
}
interface PricingCopy {
  heading: string;
  free: { title: string; priceNote: string; features: string[]; cta: string };
  plus: { title: string; features: string[]; cta: string };
  footnote: string;
}
// "S$69", "US$6.90": the dollar sign alone is ambiguous for a Singapore business.
const SYMBOLS: Record<string, string> = { SGD: 'S$', USD: 'US$', AUD: 'A$' };
const money = (p: Plan) => {
  const digits = p.priceMinor % 100 ? 2 : 0;
  const n = (p.priceMinor / 100).toLocaleString('en-SG', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  const sym = SYMBOLS[p.currency];
  return sym
    ? `${sym}${n}`
    : new Intl.NumberFormat('en-SG', { style: 'currency', currency: p.currency, minimumFractionDigits: digits }).format(
        p.priceMinor / 100,
      );
};
const byId = (id: string) => document.getElementById(id)!;
const setText = (id: string, value: string) => {
  byId(id).textContent = value;
};
// textContent only: admin words never become HTML.
const setList = (id: string, items: string[]) =>
  byId(id).replaceChildren(
    ...items.map((t) => {
      const li = document.createElement('li');
      li.textContent = t;
      return li;
    }),
  );

function applyCopy(copy: PricingCopy, tts: number | undefined) {
  setText('pricing-h', copy.heading);
  setText('free-title', copy.free.title);
  setText('free-note', copy.free.priceNote);
  setList('free-features', copy.free.features);
  setText('free-cta', copy.free.cta);
  setText('plus-title', copy.plus.title);
  // {voice} is the monthly cloud voice quota. With no quota the bullet would promise nothing, so it is left out.
  setList(
    'plus-features',
    copy.plus.features.flatMap((f) =>
      !f.includes('{voice}') ? [f] : tts ? [f.replaceAll('{voice}', tts.toLocaleString('en-SG'))] : [],
    ),
  );
  setText('plus-cta', copy.plus.cta);
  setText('pricing-fine', copy.footnote);
}

async function loadPrices() {
  const amount = byId('amount');
  const per = byId('per');
  let plans: Plan[] = [];
  let copy: PricingCopy | undefined;
  try {
    const res = await fetch('/api/plans', { headers: { Accept: 'application/json' } });
    if (res.ok) ({ plans, copy } = (await res.json()) as { plans: Plan[]; copy?: PricingCopy });
  } catch {
    // Offline or API down: keep the words the page shipped with.
  }
  const month = plans.find((p) => p.code === 'plus' && p.interval === 'month');
  const year = plans.find((p) => p.code === 'plus' && p.interval === 'year');
  const free = plans.find((p) => p.code === 'free');
  if (free) setText('free-amount', money(free));
  if (copy) applyCopy(copy, (year ?? month)?.ttsCharsMonth);
  if (month && year) {
    const saved = Math.round(12 - year.priceMinor / month.priceMinor);
    if (saved > 0) {
      const save = byId('save');
      save.textContent = `${saved} month${saved === 1 ? '' : 's'} free`;
      save.hidden = false;
    }
  }
  const show = (b: 'month' | 'year') => {
    const p = b === 'month' ? month : year;
    amount.textContent = p ? money(p) : 'See the app';
    amount.classList.toggle('words', !p);
    per.textContent = p ? (b === 'month' ? 'a month' : 'a year') : '';
    document
      .querySelectorAll<HTMLButtonElement>('[data-b]')
      .forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.b === b)));
  };
  document
    .querySelectorAll<HTMLButtonElement>('[data-b]')
    .forEach((btn) => btn.addEventListener('click', () => show(btn.dataset.b as 'month' | 'year')));
  show(year || !month ? 'year' : 'month');
}
void loadPrices();

// Hero: the headline is inked in from the top, then the ribbon drops in at the line you left. It starts once the fonts
// are in, because a late font would wrap the lines again under the reader's eyes.
async function enter() {
  const root = document.documentElement;
  const fonts = ['400 40px "Literata Variable"', '400 17px "Geist Variable"', '500 23px "Newsreader Variable"'];
  await Promise.race([
    Promise.all(fonts.map((f) => document.fonts.load(f))).catch(() => {}),
    new Promise((done) => setTimeout(done, 2000)),
  ]);
  const shown = getComputedStyle($('#headline')).opacity !== '0'; // The CSS fallback got there first.
  delete root.dataset.enter;
  if (shown) return;
  const headline = $('#headline');
  headline.classList.add('inking');
  gsap
    .timeline({ defaults: { ease: 'expo.out' } })
    .from(
      '#cover',
      {
        rotationY: -38,
        x: -40,
        autoAlpha: 0,
        transformPerspective: 1200,
        transformOrigin: '0 50%',
        duration: 1.1,
        clearProps: 'all',
      },
      0,
    )
    .from(headline, { y: 22, duration: 1.1, clearProps: 'transform' }, 0.1)
    .fromTo(
      headline,
      { '--inked': '-40%' },
      {
        '--inked': '100%',
        duration: 1.1,
        ease: 'power1.out',
        clearProps: '--inked',
        onComplete: () => headline.classList.remove('inking'),
      },
      0.1,
    )
    .from(
      '#headline .rib',
      { scaleY: 0, transformOrigin: '50% 0', duration: 0.5, ease: 'back.out(1.6)', clearProps: 'all' },
      0.75,
    )
    .from('[data-hero]', { y: 18, autoAlpha: 0, duration: 0.8, stagger: 0.08, clearProps: 'all' }, 0.4);
}
if (!reduce) void enter();

// Pick a book: its cover swings in and the first and last screens take its colours.
const cover = $<HTMLImageElement>('#cover');
const picks = $$<HTMLButtonElement>('.pick');
let wanted = '';
let turning: gsap.core.Timeline | undefined;
const preload = (b: HTMLButtonElement) => {
  const img = new Image();
  img.src = b.dataset.cover!;
  return img.decode().catch(() => {});
};
async function pick(b: HTMLButtonElement) {
  const id = b.dataset.book!;
  if (b.getAttribute('aria-pressed') === 'true') return;
  wanted = id;
  picks.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  await preload(b);
  if (wanted !== id) return;
  $$('[data-follows]').forEach((r) => (r.dataset.room = id));
  tint();
  const swap = () => {
    cover.src = b.dataset.cover!;
    cover.alt = `${b.dataset.title} cover`;
    $('#stop').textContent = b.dataset.stop!;
  };
  if (reduce) return swap();
  // The words change while the headline is out of sight, since a new ending can wrap every line after it.
  turning?.kill();
  const spin = { transformPerspective: 1200, transformOrigin: '0 50%' };
  gsap.killTweensOf(cover);
  turning = gsap
    .timeline()
    .to(cover, { ...spin, rotationY: -88, autoAlpha: 1, x: 0, duration: 0.2, ease: 'power2.in' }, 0)
    .to('#headline', { opacity: 0, duration: 0.2, ease: 'power1.in' }, 0)
    .add(swap)
    .to(cover, { rotationY: 0, duration: 0.55, ease: 'expo.out', clearProps: 'all' })
    .to('#headline', { opacity: 1, duration: 0.4, ease: 'power1.out', clearProps: 'opacity' }, '<');
}
picks.forEach((b) => {
  b.addEventListener('click', () => void pick(b));
  b.addEventListener('pointerenter', () => void preload(b), { once: true });
});

// Parts of each section rise as they enter. Only what is still below the fold is touched, so nothing on screen flashes.
if (!reduce) {
  const below = $$('[data-reveal]').filter((el) => el.getBoundingClientRect().top > innerHeight);
  gsap.set(below, { y: 28, opacity: 0 }); // Opacity, not visibility: the Tab key can still reach what waits below.
  ScrollTrigger.batch(below, {
    start: 'top 90%',
    once: true,
    onEnter: (els) =>
      gsap.to(els, {
        y: 0,
        opacity: 1,
        duration: 0.9,
        ease: 'expo.out',
        stagger: 0.08,
        overwrite: true,
        clearProps: 'all',
      }),
  });
  // The three books are set down on the shelf, and the last one leans.
  const down = { trigger: '#shelf', start: 'top 75%', once: true };
  gsap.from('.spine', {
    y: -70,
    autoAlpha: 0,
    duration: 0.6,
    ease: 'power3.in',
    stagger: 0.12,
    clearProps: 'transform,opacity,visibility',
    scrollTrigger: down,
  });
}

// The book you can turn
const turns = $('#turns');
turns.hidden = false;
mountBook($('#book'), { prev: $('[data-turn="prev"]'), next: $('[data-turn="next"]'), at: $('span', turns) }, reduce);

// Comic: the phone's view moves from panel to panel, like the reader app
{
  const screen = $('#screen');
  const cam = $('.cam', screen);
  const hole = $('.cam > svg:last-child path', screen);
  let at = 1;
  const show = (i: number) => {
    at = (i + PANELS.length) % PANELS.length;
    const [x, y, w, h] = PANELS[at]!;
    const z = Math.min(262 / w, 440 / h);
    cam.style.transform = `translate(${135 - (x + w / 2) * z}px,${235 - (y + h / 2) * z}px) scale(${z})`;
    hole.setAttribute('d', `M-900-900H1500V1800H-900zM${x} ${y}v${h}h${w}v${-h}z`);
    $('.phonebar span', screen).textContent = `Panel ${at + 1} of ${PANELS.length}`;
    $$('.sheet button').forEach((b, n) => b.setAttribute('aria-pressed', String(n === at)));
  };
  show(at);
  $$('.sheet button').forEach((b, n) => b.addEventListener('click', () => show(n)));
  screen.addEventListener('click', (e) => {
    const step = (e.target as Element).closest<HTMLElement>('[data-step]')?.dataset.step;
    if (step) return show(at + Number(step));
    if ((e.target as Element).closest('.phonebar')) return;
    const r = screen.getBoundingClientRect();
    show(at + (e.clientX - r.left < r.width * 0.3 ? -1 : 1));
  });
}

// Read aloud with the visitor's own device voice. Without one (or if it stays silent) the highlight moves on a timer.
{
  const button = $('#play');
  const parts = $$('#said span');
  const synth = 'speechSynthesis' in window ? speechSynthesis : null;
  let run = 0; // Changes on every start and stop, so late events from an old run are ignored.
  let timer = 0;
  const light = (i: number) => parts.forEach((el, n) => el.classList.toggle('on', n === i));
  const stop = () => {
    run++;
    clearTimeout(timer);
    synth?.cancel();
    button.setAttribute('aria-label', 'Play');
    button.classList.remove('playing');
  };
  const read = (i: number, me: number) => {
    if (me !== run) return;
    if (i === parts.length) return stop();
    light(i);
    const text = parts[i]!.textContent!;
    const next = () => {
      if (me !== run) return;
      clearTimeout(timer);
      read(i + 1, me);
    };
    if (!synth) return void (timer = window.setTimeout(next, text.length * 55));
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-GB';
    let failed = false;
    const silent = () => {
      if (failed || me !== run) return;
      failed = true;
      u.onend = null;
      synth.cancel();
      clearTimeout(timer);
      timer = window.setTimeout(next, text.length * 55);
    };
    u.onstart = () => clearTimeout(timer);
    u.onend = next;
    u.onerror = silent;
    timer = window.setTimeout(silent, 2500);
    synth.speak(u);
  };
  button.addEventListener('click', () => {
    if (button.classList.contains('playing')) return stop();
    run++;
    button.setAttribute('aria-label', 'Stop');
    button.classList.add('playing');
    read(0, run);
  });
  new IntersectionObserver(([e]) => {
    if (e && !e.isIntersecting && button.classList.contains('playing')) stop();
  }).observe($('#listening'));
  addEventListener('pagehide', stop);
}
tint();
