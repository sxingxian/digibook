import type { Book } from './books';
import { sentences } from './voice';

/**
 * The line you left, for the Reading page. Kept on this device only and never sent: the server holds books encrypted,
 * so it must not get their text this way. Signing out, deleting the book or another account signing in removes it.
 */
export interface Place {
  locator: string;
  progress: number;
  /** Chapter or page. */
  label: string;
  /** Minutes left in the book. */
  left?: number;
  was?: string;
  next?: string;
  at: number;
}
const KEY = 'db-places';

function all(): Record<string, Place> {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, Place> | null) ?? {};
  } catch {
    return {};
  }
}
function store(places: Record<string, Place>) {
  try {
    localStorage.setItem(KEY, JSON.stringify(places));
  } catch {
    /* storage full: the Reading page shows the title without the line */
  }
}

export const savePlace = (id: string, p: Omit<Place, 'at'>) => store({ ...all(), [id]: { ...p, at: Date.now() } });
export function removePlace(id: string) {
  const { [id]: _gone, ...rest } = all();
  store(rest);
}
export const clearPlaces = () => localStorage.removeItem(KEY);

/** This device's place in the book, unless another device has read on since. */
export function placeOf(book: Pick<Book, 'id' | 'locator' | 'readAt'>): Place | null {
  const p = all()[book.id];
  if (!p) return null;
  return p.locator === book.locator || !book.readAt || p.at > new Date(book.readAt).getTime() ? p : null;
}

const WAS_MAX = 170;
const NEXT_MIN = 90;
const NEXT_MAX = 260;

/**
 * The last sentence before the page and the first ones on it. `before` and `after` are the paragraphs on each side of
 * the page's start; `mid` says the start falls inside a paragraph, so the last of `before` runs on into `after`.
 */
export function passage(before: string[], after: string[], mid: boolean, lang?: string | null): { was?: string; next?: string } {
  let was = before.flatMap((p) => sentences(p, lang)).at(-1);
  let rest = after.flatMap((p) => sentences(p, lang));
  if (mid && was && rest.length) {
    // A sentence that crosses the page break counts as read, as a whole, unless nothing follows it.
    const joined = sentences(`${before.at(-1)}${after[0]}`, lang);
    const head = sentences(before.at(-1)!, lang).length;
    if (joined.length < head + sentences(after[0]!, lang).length && rest.length > 1) {
      was = joined[head - 1];
      rest = rest.slice(1);
    }
  }
  let next = '';
  for (const s of rest) {
    if (next && (next.length >= NEXT_MIN || next.length + s.length > NEXT_MAX)) break;
    next = next ? `${next} ${s}` : s;
  }
  if (was && was.length > WAS_MAX) was = `…${was.slice(-WAS_MAX).replace(/^\S*\s/, '')}`;
  if (next.length > NEXT_MAX) next = `${next.slice(0, NEXT_MAX).replace(/\s\S*$/, '')}…`;
  return { was, next: next || undefined };
}

const BLOCK = 'p,li,blockquote,dd,dt,td,div,section,body';
const SKIP = 'h1,h2,h3,h4,h5,h6,script,style,rt,figcaption,nav,sup';
const NEAR = 1500;

/** The passage around the start of the page on screen. */
export function passageAt(page: Range, lang?: string | null): { was?: string; next?: string } {
  const doc = page.startContainer.ownerDocument;
  if (!doc?.body) return {};
  const before: string[] = [];
  const after: string[] = [];
  let mid = false;
  let block: Element | null = null;
  let size = 0;
  const walk = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n && size < NEAR; n = walk.nextNode()) {
    const el = n.parentElement;
    const text = n.textContent ?? '';
    if (!el || !text.trim() || el.closest(SKIP)) continue;
    const own = el.closest(BLOCK);
    const fresh = own !== block;
    block = own;
    const add = (list: string[], s: string, start: boolean) => (start || !list.length ? list.push(s) : (list[list.length - 1] += s));
    if (n === page.startContainer) {
      const [head, tail] = [text.slice(0, page.startOffset), text.slice(page.startOffset)];
      if (head) add(before, head, fresh);
      mid = Boolean(before.length) && (!fresh || Boolean(head.trim()));
      if (tail) add(after, tail, true), (size += tail.length);
    } else if (page.comparePoint(n, 0) < 0) {
      add(before, text, fresh);
      if (before.length > 4) before.shift();
    } else {
      if (!after.length) mid = Boolean(before.length) && !fresh;
      add(after, text, fresh);
      size += text.length;
    }
  }
  return passage(before, after, mid, lang);
}
