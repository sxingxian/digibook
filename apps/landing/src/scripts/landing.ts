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
        lenis.scrollTo(el, { offset: -64 });
      }
    }),
  );
}

// Headline word reveal (react-bits style split text)
const h = document.getElementById('headline')!;
if (!reduce) {
  const words = h.textContent!.split(' ');
  h.replaceChildren(
    ...words.flatMap((w, i) => {
      const outer = document.createElement('span');
      outer.className = 'w';
      const inner = document.createElement('span');
      inner.textContent = w;
      outer.append(inner);
      return i < words.length - 1 ? [outer, ' '] : [outer];
    }),
  );
  h.setAttribute('aria-label', words.join(' '));
  gsap.from('#headline .w>span', { yPercent: 110, duration: 0.9, ease: 'expo.out', stagger: 0.06, delay: 0.15 });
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

// Pricing, from the plans set in the admin portal
interface Plan {
  code: 'free' | 'plus';
  interval: 'month' | 'year' | null;
  priceMinor: number;
  currency: string;
  ttsCharsMonth: number;
}
// "S$69", "US$6.90": the dollar sign alone is ambiguous for a Singapore business.
const SYMBOLS: Record<string, string> = { SGD: 'S$', USD: 'US$', AUD: 'A$' };
const money = (p: Plan) => {
  const digits = p.priceMinor % 100 ? 2 : 0;
  const n = (p.priceMinor / 100).toLocaleString('en-SG', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const sym = SYMBOLS[p.currency];
  return sym ? `${sym}${n}` : new Intl.NumberFormat('en-SG', { style: 'currency', currency: p.currency, minimumFractionDigits: digits }).format(p.priceMinor / 100);
};

async function loadPrices() {
  const amount = document.getElementById('amount')!;
  const per = document.getElementById('per')!;
  let plans: Plan[] = [];
  try {
    const res = await fetch('/api/plans', { headers: { Accept: 'application/json' } });
    if (res.ok) plans = ((await res.json()) as { plans: Plan[] }).plans;
  } catch {
    // Offline or API down: fall through to the message below.
  }
  const month = plans.find((p) => p.code === 'plus' && p.interval === 'month');
  const year = plans.find((p) => p.code === 'plus' && p.interval === 'year');
  const free = plans.find((p) => p.code === 'free');
  if (free) document.getElementById('free-price')!.firstChild!.textContent = money(free);
  const tts = (year ?? month)?.ttsCharsMonth;
  if (tts) document.getElementById('tts')!.textContent = `Natural cloud voices, ${tts.toLocaleString('en-SG')} characters a month`;
  if (month && year) {
    const saved = Math.round(12 - year.priceMinor / month.priceMinor);
    if (saved > 0) {
      const save = document.getElementById('save')!;
      save.textContent = `${saved} month${saved === 1 ? '' : 's'} free`;
      save.hidden = false;
    }
  }
  const show = (b: 'month' | 'year') => {
    const p = b === 'month' ? month : year;
    amount.textContent = p ? money(p) : 'See the app';
    per.textContent = p ? (b === 'month' ? 'a month' : 'a year') : '';
    document.querySelectorAll<HTMLButtonElement>('[data-b]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.b === b)));
  };
  document.querySelectorAll<HTMLButtonElement>('[data-b]').forEach((btn) => btn.addEventListener('click', () => show(btn.dataset.b as 'month' | 'year')));
  show(year || !month ? 'year' : 'month');
}
void loadPrices();

// Story: swap the phone screen as each step reaches the middle
const screens = [...document.querySelectorAll<HTMLElement>('.screen')];
const showScreen = (s: string) => screens.forEach((el) => el.classList.toggle('on', el.dataset.s === s));
const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && showScreen((e.target as HTMLElement).dataset.step!)), {
  rootMargin: '-45% 0px -45% 0px',
});
document.querySelectorAll('.step').forEach((s) => io.observe(s));

// three.js book, loaded after first paint so the page is readable straight away
const canvas = document.getElementById('book') as HTMLCanvasElement;
const startBook = () => import('./book').then((m) => m.mountBook(canvas, reduce));
if ('requestIdleCallback' in window) requestIdleCallback(startBook, { timeout: 1500 });
else setTimeout(startBook, 200);
