import type { NoteColor } from './library';

/**
 * Highlights from a Kindle: "My Clippings.txt" from the device, or the notebook the Kindle app exports as HTML. Read on
 * this device only. Pure functions, so they are easy to test; finding the words in a book is in lib/findwords.
 */
export interface Clip {
  quote: string;
  note: string;
  color: NoteColor;
  /** Kindle's own counter, only good for order. 0: not given. */
  at: number;
  date: string | null;
}
export interface ClippedBook {
  title: string;
  authors: string;
  clips: Clip[];
}

/** 10 MB is years of highlights. */
export const MAX_CLIPPINGS = 10_000_000;
const LIMIT = /^<.*>$/; // "<You have reached the clipping limit for this item>", in the Kindle's language.

/** What each language calls a note and a bookmark. Anything else with words under it is a highlight. */
const NOTE = /\b(your note|notiz|nota|note sur|votre note|notitie|notatka|заметка)\b|メモ|笔记|筆記|заметка/i;
const MARK = /\b(bookmark|lesezeichen|signet|marcador|segnalibro|bladwijzer|zakładka)\b|ブックマーク|书签|書籤|закладка/i;
const numbers = (s: string) => (s.match(/\d+/g) ?? []).map(Number);

interface Entry {
  kind: 'highlight' | 'note';
  text: string;
  from: number;
  to: number;
  date: string | null;
}

/** Notes join the highlight they were made on. A highlight that was made longer or shorter appears twice: the last one counts. */
function join(entries: Entry[]): Clip[] {
  const marks: (Entry & { note: string })[] = [];
  for (const e of entries.filter((e) => e.kind === 'highlight')) {
    const same = marks.findIndex((m) => e.from <= m.to && m.from <= e.to && (m.text.includes(e.text) || e.text.includes(m.text)));
    if (same >= 0) marks.splice(same, 1);
    marks.push({ ...e, note: '' });
  }
  for (const n of entries.filter((e) => e.kind === 'note')) {
    const on = marks.filter((m) => m.from <= n.from && n.from <= m.to).at(-1);
    if (on) on.note = [on.note, n.text].filter(Boolean).join('\n');
  }
  return marks.sort((a, b) => a.from - b.from).map((m) => ({ quote: m.text.slice(0, 4000), note: m.note.slice(0, 4000), color: 'yellow', at: m.from, date: m.date }));
}

const dateIn = (line: string) => {
  // English dates only: other languages can't be read without guessing, and the day a highlight was made is a detail.
  const said = /added on (.+)$/i.exec(line)?.[1];
  const t = said ? Date.parse(said) : NaN;
  return Number.isNaN(t) ? null : new Date(t).toISOString();
};

/** "The Time Machine (H. G. Wells)": the last brackets hold the author. */
function heading(line: string) {
  const m = /^(.*\S)\s*\(([^()]*(?:\([^()]*\)[^()]*)*)\)\s*$/.exec(line);
  return m ? { title: m[1]!, authors: m[2]! } : { title: line.trim(), authors: '' };
}

export function readClippings(text: string): ClippedBook[] {
  const books = new Map<string, Entry[]>();
  if (!/^={6,}\s*$/m.test(text)) return [];
  for (const part of text.replace(/\uFEFF/g, '').split(/^={6,}\s*$/m)) {
    const lines = part.replace(/^\s*\n/, '').split(/\r?\n/);
    const [head = '', info = ''] = lines;
    const body = lines.slice(2).join('\n').trim();
    if (!head.trim() || !/^\s*-/.test(info) || !body || LIMIT.test(body) || MARK.test(info)) continue;
    // "page 12 | location 170-171 | added on ...": the location, or the page when a book has no locations.
    const where = info.split('|').slice(0, -1);
    const [from = 0, to = from] = numbers(where.at(-1) ?? '');
    const list = books.get(head.trim()) ?? [];
    list.push({ kind: NOTE.test(info) ? 'note' : 'highlight', text: body, from, to: Math.max(from, to), date: dateIn(info) });
    books.set(head.trim(), list);
  }
  return [...books].map(([head, entries]) => ({ ...heading(head), clips: join(entries) })).filter((b) => b.clips.length);
}

const COLORS: Record<string, NoteColor> = { yellow: 'yellow', blue: 'blue', pink: 'pink', orange: 'pink', green: 'green' };

/** The notebook export: one book, a heading and a text for each highlight, a note right after the highlight it is about. */
export function readNotebook(html: string): ClippedBook[] {
  const doc = new DOMParser().parseFromString(html, 'text/html'); // Never shown, and nothing in it runs or loads.
  const said = (q: string) => doc.querySelector(q)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const clips: Clip[] = [];
  let head = '';
  let color: NoteColor | null = null;
  for (const el of doc.querySelectorAll('.noteHeading, .noteText')) {
    if (el.classList.contains('noteHeading')) {
      // The export closes its headings with the wrong tag, so a heading may hold the text that follows it: only its own words.
      const own = [...el.childNodes].filter((n) => !(n instanceof Element && n.matches('.noteText, .noteHeading')));
      head = own.map((n) => n.textContent).join('').trim();
      const c = /highlight_(\w+)/.exec(el.querySelector('[class^="highlight_"]')?.className ?? '')?.[1];
      color = c ? (COLORS[c] ?? 'yellow') : null;
      continue;
    }
    const quote = [...el.childNodes].filter((n) => !(n instanceof Element && n.matches('.noteText, .noteHeading'))).map((n) => n.textContent).join('').replace(/\s+/g, ' ').trim();
    if (!quote) continue;
    if (color) clips.push({ quote: quote.slice(0, 4000), note: '', color, at: numbers(head).at(-1) ?? 0, date: null });
    else if (clips.length && !MARK.test(head)) clips.at(-1)!.note = [clips.at(-1)!.note, quote].filter(Boolean).join('\n').slice(0, 4000);
  }
  const title = said('.bookTitle');
  return title && clips.length ? [{ title, authors: said('.authors'), clips }] : [];
}

export async function readKindleFile(file: File): Promise<ClippedBook[]> {
  if (file.size > MAX_CLIPPINGS) return [];
  const bytes = new Uint8Array(await file.arrayBuffer());
  const text = new TextDecoder(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : 'utf-8').decode(bytes);
  return /<html|class=["']noteText/i.test(text.slice(0, 200_000)) ? readNotebook(text) : readClippings(text);
}

// ===== Which book =====

const plain = (s: string) =>
  s
    .toLocaleLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .match(/[\p{L}\p{N}]+/gu) ?? [];
/** Shops add "(Series Book 2)" or ": A Novel" to titles. */
const short = (t: string) => plain(t.split(/[:([]/)[0]!).filter((w, i) => i > 0 || !/^(the|a|an)$/.test(w)).join(' ');

/** The book in the library these came from, or null. Titles must agree; the author settles it between two that do. */
export function bookFor<T extends { title: string; authors: string }>(clipped: Pick<ClippedBook, 'title' | 'authors'>, library: T[]): T | null {
  const want = short(clipped.title);
  if (!want) return null;
  const hits = library.filter((b) => short(b.title) === want);
  const names = new Set(plain(clipped.authors).filter((w) => w.length > 2));
  const by = (b: T) => plain(b.authors).filter((w) => names.has(w)).length;
  const best = [...hits].sort((a, b) => by(b) - by(a))[0];
  if (!best) return null;
  // The same title by someone else entirely is another book.
  return by(best) || !names.size || !plain(best.authors).length ? best : null;
}

/** An id made from the highlight itself, so the same one brought twice is one highlight. */
export async function clipId(userId: string, bookId: string, c: Pick<Clip, 'quote'>): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${userId}\n${bookId}\n${c.quote}`)));
  h[6] = (h[6]! & 0x0f) | 0x80;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const s = [...h.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}
