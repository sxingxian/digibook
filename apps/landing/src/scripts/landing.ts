import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';

const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
gsap.registerPlugin(ScrollTrigger);

// Smooth scroll (Lenis) driving ScrollTrigger
if (!reduce) {
  const lenis = new Lenis({ lerp: 0.1 });
  lenis.on('scroll', ScrollTrigger.update);
  gsap.ticker.add((t) => lenis.raf(t * 1000));
  gsap.ticker.lagSmoothing(0);
  document.querySelectorAll<HTMLAnchorElement>('a[href^="#"]').forEach((a) =>
    a.addEventListener('click', (e) => {
      const el = document.querySelector<HTMLElement>(a.getAttribute('href')!);
      if (el) {
        e.preventDefault();
        lenis.scrollTo(el, { offset: -88 });
      }
    }),
  );
}

// Headline word reveal (react-bits style split text). Words keep their <em> so the italic survives the split.
const h = document.getElementById('headline')!;
if (!reduce) {
  const label = h.textContent!.replace(/\s+/g, ' ').trim();
  const wrapWords = (text: string, italic: boolean) =>
    text.split(/(\s+)/).flatMap((w): Node[] => {
      if (!w) return [];
      if (/^\s+$/.test(w)) return [document.createTextNode(' ')];
      const outer = document.createElement('span');
      outer.className = 'w';
      const inner = document.createElement(italic ? 'em' : 'span');
      inner.textContent = w;
      outer.append(inner);
      return [outer];
    });
  const parts = [...h.childNodes].flatMap((n) => wrapWords(n.textContent ?? '', n.nodeName === 'EM'));
  h.replaceChildren(...parts);
  h.setAttribute('aria-label', label);
  const tl = gsap.timeline({ defaults: { ease: 'expo.out' } });
  tl.from('#headline .w>*', { yPercent: 110, duration: 1, stagger: 0.05 }, 0.1).from(
    '[data-hero]',
    { y: 18, autoAlpha: 0, duration: 0.9, stagger: 0.08 },
    0.35,
  );
}

// Sections ease up as they enter. Only elements still below the fold are touched, so nothing on screen flashes.
if (!reduce) {
  const below = gsap.utils
    .toArray<HTMLElement>('[data-reveal]')
    .filter((el) => el.getBoundingClientRect().top > innerHeight);
  gsap.set(below, { y: 28, autoAlpha: 0 });
  ScrollTrigger.batch(below, {
    start: 'top 88%',
    once: true,
    onEnter: (els) =>
      gsap.to(els, { y: 0, autoAlpha: 1, duration: 0.9, ease: 'expo.out', stagger: 0.08, overwrite: true }),
  });
}

// Current section in the nav
const navLinks = [...document.querySelectorAll<HTMLAnchorElement>('nav ul a')];
const navIo = new IntersectionObserver(
  (es) =>
    es.forEach((e) => {
      if (!e.isIntersecting) return;
      navLinks.forEach((a) =>
        a.getAttribute('href') === `#${e.target.id}`
          ? a.setAttribute('aria-current', 'true')
          : a.removeAttribute('aria-current'),
      );
    }),
  { rootMargin: '-50% 0px -50% 0px' },
);
navLinks.forEach((a) => {
  const el = document.querySelector(a.getAttribute('href')!);
  if (el) navIo.observe(el);
});
navIo.observe(document.getElementById('top')!); // the hero has no link, so reaching it clears the mark

// Spotlight borders on the storage cards follow the pointer
if (matchMedia('(hover: hover)').matches) {
  document.querySelectorAll<HTMLElement>('.spot').forEach((c) =>
    c.addEventListener('pointermove', (e) => {
      const r = c.getBoundingClientRect();
      c.style.setProperty('--mx', `${e.clientX - r.left}px`);
      c.style.setProperty('--my', `${e.clientY - r.top}px`);
    }),
  );
}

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
  if (free) byId('free-price').firstChild!.textContent = money(free);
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

// Hero film: the intro lifts away, a line floats over the opening book, then paper washes in for the Read chapter
if (!reduce) {
  gsap
    .timeline({ scrollTrigger: { trigger: '.hero', start: 'top top', end: 'bottom bottom', scrub: 0.6 } })
    .to('.cue', { autoAlpha: 0, duration: 0.05 }, 0)
    .to('.intro', { autoAlpha: 0, y: -80, filter: 'blur(8px)', duration: 0.25, ease: 'power2.in' }, 0.02)
    .fromTo('.mid', { autoAlpha: 0, y: 40 }, { autoAlpha: 1, y: 0, duration: 0.14, ease: 'power2.out' }, 0.36)
    .to('.mid', { autoAlpha: 0, y: -40, duration: 0.1, ease: 'power2.in' }, 0.66)
    .to('.wash', { opacity: 1, duration: 0.2, ease: 'none' }, 0.8);
}

// Read chapter: each word inks in as the paragraph passes (react-bits ScrollReveal idea, without React)
const inkEl = document.querySelector<HTMLElement>('[data-ink]');
if (inkEl && !reduce) {
  const words = inkEl.textContent!.trim().split(/\s+/);
  inkEl.setAttribute('aria-label', words.join(' '));
  inkEl.replaceChildren(
    ...words.flatMap((w, i) => {
      const sp = document.createElement('span');
      sp.className = 'wd';
      sp.setAttribute('aria-hidden', 'true');
      sp.textContent = w;
      return i < words.length - 1 ? [sp, document.createTextNode(' ')] : [sp];
    }),
  );
  const spans = [...inkEl.querySelectorAll<HTMLElement>('.wd')];
  let lit = -1;
  ScrollTrigger.create({
    trigger: inkEl,
    start: 'top 80%',
    end: 'bottom 45%',
    onUpdate: (st) => {
      const n = Math.round(st.progress * spans.length);
      if (n === lit) return;
      lit = n;
      spans.forEach((el, i) => (el.style.opacity = i < n ? '1' : ''));
    },
  });
}
const sweep = document.querySelector<HTMLElement>('[data-sweep]');
if (sweep && !reduce) {
  ScrollTrigger.create({
    trigger: sweep,
    start: 'top 80%',
    end: 'top 40%',
    onUpdate: (st) => sweep.style.setProperty('--sw', `${(st.progress * 100).toFixed(1)}%`),
  });
}

// Reel: on wide screens the panels slide sideways while the section is pinned; phones get a plain stack
const reel = document.querySelector<HTMLElement>('.reel');
const trackX = document.querySelector<HTMLElement>('.track-x');
if (reel && trackX && !reduce) {
  gsap.matchMedia().add('(min-width: 901px)', () => {
    const dist = () => Math.max(0, trackX.scrollWidth - innerWidth);
    const setHeight = () => reel.style.setProperty('--reel-h', `${innerHeight + dist()}px`);
    setHeight();
    const tween = gsap.to(trackX, {
      x: () => -dist(),
      ease: 'none',
      scrollTrigger: {
        trigger: reel,
        start: 'top top',
        end: 'bottom bottom',
        scrub: 0.5,
        invalidateOnRefresh: true,
        onRefreshInit: setHeight,
        onUpdate: (st) => reel.style.setProperty('--p', st.progress.toFixed(3)),
      },
    });
    return () => {
      tween.scrollTrigger?.kill();
      tween.kill();
      reel.style.removeProperty('--reel-h');
    };
  });
}

// three.js book, loaded after first paint so the page is readable straight away
const canvas = document.getElementById('book') as HTMLCanvasElement;
const startBook = () => import('./book').then((m) => m.mountBook(canvas, reduce));
if ('requestIdleCallback' in window) requestIdleCallback(startBook, { timeout: 1500 });
else setTimeout(startBook, 200);
