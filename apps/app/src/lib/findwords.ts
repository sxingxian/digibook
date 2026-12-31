import { inPages, type Format } from './formats';
import { loadPdf } from './pdf';
import { lines, placeOfMark, type Area } from './pdfview';

/**
 * Finds words in a book that were highlighted somewhere else, and says where they are the way our own highlights do.
 * Only letters and digits are compared: two editions of one text differ in quotes, dashes, spaces and hyphens.
 */
export interface Place {
  locator: string;
  label: string;
  progress: number;
}
const LETTER = /[\p{L}\p{N}]/u;

/** A text as letters only, and where each of them was. */
export function letters(text: string): { flat: string; at: number[] } {
  let flat = '';
  const at: number[] = [];
  let i = 0;
  for (const ch of text) {
    if (LETTER.test(ch)) {
      const low = ch.toLocaleLowerCase();
      flat += low;
      for (let k = 0; k < low.length; k++) at.push(i);
    }
    i += ch.length;
  }
  return { flat, at };
}

/** Every start of `want` in `flat`. Long quotes whose middle differs are found by how they begin and end. */
export function hits(flat: string, want: string, max = 50): [number, number][] {
  const out: [number, number][] = [];
  for (let i = flat.indexOf(want); i >= 0 && out.length < max; i = flat.indexOf(want, i + 1)) out.push([i, i + want.length]);
  if (out.length || want.length < 80) return out;
  const [head, tail] = [want.slice(0, 32), want.slice(-32)];
  for (let i = flat.indexOf(head); i >= 0 && out.length < max; i = flat.indexOf(head, i + 1)) {
    const end = flat.indexOf(tail, i + head.length);
    if (end >= 0 && Math.abs(end + tail.length - i - want.length) < want.length * 0.2) out.push([i, end + tail.length]);
  }
  return out;
}

/**
 * One place for each quote. A quote found once is certain. One found more than once (a short one) goes where it best
 * keeps the order the reader's highlights had, between the certain ones around it.
 */
export function settle(found: { at: number; hits: number[] }[]): (number | null)[] {
  const sure = found.filter((f) => f.hits.length === 1 && f.at).map((f) => ({ at: f.at, pos: f.hits[0]! })).sort((a, b) => a.at - b.at);
  return found.map((f) => {
    if (f.hits.length < 2 || !f.at || !sure.length) return f.hits[0] ?? null;
    const before = sure.filter((s) => s.at <= f.at).at(-1);
    const after = sure.find((s) => s.at > f.at);
    const guess = before && after ? before.pos + ((f.at - before.at) / (after.at - before.at)) * (after.pos - before.pos) : (before ?? after)!.pos;
    return [...f.hits].sort((a, b) => Math.abs(a - guess) - Math.abs(b - guess))[0]!;
  });
}

const tick = () => new Promise((r) => setTimeout(r));

type Quote = { quote: string; at: number };
interface Part {
  flat: string;
  /** Turns a stretch of this part's letters into a place. */
  place(from: number, to: number): { locator: string; label: string } | null;
}

async function find(parts: Part[], quotes: Quote[]): Promise<(Place | null)[]> {
  const starts: number[] = [];
  let total = 0;
  for (const p of parts) {
    starts.push(total);
    total += p.flat.length;
  }
  const found: { at: number; hits: number[]; ends: Map<number, number> }[] = [];
  for (const q of quotes) {
    const want = letters(q.quote).flat;
    const ends = new Map<number, number>();
    if (want) parts.forEach((p, n) => hits(p.flat, want).forEach(([a, b]) => ends.set(starts[n]! + a, starts[n]! + b)));
    found.push({ at: q.at, hits: [...ends.keys()], ends });
    await tick(); // A long book and many highlights: the page keeps moving.
  }
  return settle(found).map((pos, i) => {
    if (pos === null) return null;
    const n = starts.findLastIndex((s) => s <= pos);
    const place = parts[n]!.place(pos - starts[n]!, found[i]!.ends.get(pos)! - starts[n]!);
    return place && { ...place, progress: total ? pos / total : 0 };
  });
}

/** Text nodes of a page in order, leaving out what is never shown. */
function textNodes(doc: Document): Text[] {
  const walk = doc.createTreeWalker(doc.body ?? doc.documentElement, NodeFilter.SHOW_TEXT, (n) => (n.parentElement?.closest('script, style, rt, rp') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
  const out: Text[] = [];
  while (walk.nextNode()) out.push(walk.currentNode as Text);
  return out;
}

async function flowing(file: File): Promise<Part[]> {
  const [{ makeBook }, cfi] = await Promise.all([import('foliate-js/view.js'), import('foliate-js/epubcfi.js')]);
  const book = await makeBook(file);
  // The chapter a file belongs to: the last contents entry at or before it.
  const chapters: { index: number; label: string }[] = [];
  const list = async (items?: FoliateTocItem[] | null) => {
    for (const t of items ?? []) {
      const to = await Promise.resolve(book.resolveHref?.(t.href)).catch(() => null);
      if (to) chapters.push({ index: to.index, label: t.label?.trim() ?? '' });
      await list(t.subitems);
    }
  };
  await list(book.toc);
  const parts: Part[] = [];
  for (const [index, section] of (book.sections ?? []).entries()) {
    const doc = await section.createDocument?.().catch(() => null);
    if (!doc) continue;
    const nodes = textNodes(doc);
    const starts: number[] = [];
    let text = '';
    for (const n of nodes) {
      starts.push(text.length);
      text += n.data;
    }
    const { flat, at } = letters(text);
    const spot = (i: number): [Text, number] => {
      const k = starts.findLastIndex((s) => s <= i);
      return [nodes[k]!, i - starts[k]!];
    };
    parts.push({
      flat,
      place(from, to) {
        const range = doc.createRange();
        range.setStart(...spot(at[from]!));
        const [end, off] = spot(at[to - 1]!);
        range.setEnd(end, Math.min(end.length, off + (end.data.codePointAt(off)! > 0xffff ? 2 : 1)));
        return { locator: cfi.joinIndir(section.cfi ?? cfi.fake.fromIndex(index), cfi.fromRange(range)), label: (chapters.filter((c) => c.index <= index).at(-1)?.label ?? '').slice(0, 300) };
      },
    });
    await tick();
  }
  return parts;
}

async function pages(file: File): Promise<{ parts: Part[]; close: () => void }> {
  const pdf = await loadPdf(await file.arrayBuffer());
  const parts: Part[] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const { items } = await page.getTextContent();
    const view = page.getViewport({ scale: 1 });
    let text = '';
    const pieces: { start: number; end: number; box: Area }[] = [];
    for (const it of items) {
      if (!('str' in it) || !it.str) continue;
      const [left, base] = [it.transform[4] as number, it.transform[5] as number];
      const [x1, y1] = view.convertToViewportPoint(left, base - it.height * 0.2) as [number, number];
      const [x2, y2] = view.convertToViewportPoint(left + it.width, base + it.height * 0.85) as [number, number];
      const clip = (v: number) => Math.min(1, Math.max(0, v));
      const [x, y] = [clip(Math.min(x1, x2) / view.width), clip(Math.min(y1, y2) / view.height)];
      pieces.push({ start: text.length, end: text.length + it.str.length, box: { x, y, w: clip(Math.max(x1, x2) / view.width) - x, h: clip(Math.max(y1, y2) / view.height) - y } });
      text += it.str;
    }
    page.cleanup();
    const { flat, at } = letters(text);
    parts.push({
      flat,
      place(from, to) {
        const [a, b] = [at[from]!, at[to - 1]! + 1];
        // Within a piece the letters are taken as equally wide, which is close enough to mark the right words.
        const boxes = pieces
          .filter((p) => p.end > a && p.start < b)
          .map(({ start, end, box }) => {
            const [l, r] = [(Math.max(a, start) - start) / (end - start), (Math.min(b, end) - start) / (end - start)];
            return { ...box, x: box.x + box.w * l, w: box.w * (r - l) };
          });
        return boxes.length ? { locator: placeOfMark(n, lines(boxes)), label: `Page ${n}` } : null;
      },
    });
  }
  return { parts, close: () => void pdf.loadingTask.destroy() };
}

/** Where each quote is in the book, or null for one that isn't there. */
export async function findQuotes(file: File, format: Format, quotes: Quote[]): Promise<(Place | null)[]> {
  if (format === 'cbz') return quotes.map(() => null);
  if (!inPages(format)) return find(await flowing(file), quotes);
  const { parts, close } = await pages(file);
  try {
    return await find(parts, quotes);
  } finally {
    close();
  }
}
