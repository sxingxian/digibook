import { api } from '@digibook/ui';

export interface SavedWord {
  id: string;
  word: string;
  meaning: string;
  sentence: string;
  language: string | null;
  bookId: string | null;
  title: string | null;
  due: string;
  createdAt: string;
}
/** At most this many a day, so a break of a month doesn't end in a wall of words. */
export const A_DAY = 20;

export const listWords = () => api<{ words: SavedWord[] }>('/words').then((r) => r.words);
export const saveWord = (w: { bookId: string; word: string; meaning: string; sentence: string; language: string | null }) => api('/words', { method: 'POST', body: w });
export const reviewWord = (id: string, knew: boolean) => api<{ due: string }>(`/words/${id}/review`, { method: 'POST', body: { knew } });
export const deleteWord = (id: string) => api(`/words/${id}`, { method: 'DELETE' });

const midnight = (d: Date, days = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
/** How many words were reviewed on this device today. */
const doneKey = 'db-words-done';
export function doneToday(now = new Date()): number {
  const [day, n] = (localStorage.getItem(doneKey) ?? '').split('|');
  return Number(day) === midnight(now) ? Number(n) || 0 : 0;
}
export const countDone = (now = new Date()) => localStorage.setItem(doneKey, `${midnight(now)}|${doneToday(now) + 1}`);

/** Today's words: due by the end of the day, longest waiting first. */
export const dueToday = (words: SavedWord[], done: number, now = new Date()) =>
  words
    .filter((w) => Date.parse(w.due) < midnight(now, 1))
    .sort((a, b) => a.due.localeCompare(b.due))
    .slice(0, Math.max(0, A_DAY - done));

export function when(due: string, now = new Date()): string {
  const days = Math.round((midnight(new Date(due)) - midnight(now)) / 86400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days < 14) return `In ${days} days`;
  if (days < 60) return `In ${Math.round(days / 7)} weeks`;
  return days < 730 ? `In ${Math.round(days / 30)} months` : `In ${Math.round(days / 365)} years`;
}

// ===== Where a word was =====

export interface Near {
  sentence: string;
  /** Empty where a page doesn't say where paragraphs are (PDF). */
  paragraph: string;
}
const tidy = (s: string) => s.replace(/\s+/g, ' ').trim();
const MAX = 600;

/** The sentence of `text` around a place in it. A very long one is cut on both sides. */
export function sentenceAt(text: string, from: number, to: number, lang?: string | null): string {
  const start = Math.max(0, from - 1500);
  const part = text.slice(start, to + 1500).replace(/\s/g, ' '); // A line break in the file is not the end of a sentence.
  let seg: Intl.Segmenter;
  try {
    seg = new Intl.Segmenter(lang || undefined, { granularity: 'sentence' });
  } catch {
    seg = new Intl.Segmenter(undefined, { granularity: 'sentence' });
  }
  const hit = [...seg.segment(part)].filter((s) => s.index < to - start && s.index + s.segment.length > from - start);
  if (!hit.length) return tidy(text.slice(from, to)).slice(0, MAX);
  const [a, b] = [start + hit[0]!.index, start + hit.at(-1)!.index + hit.at(-1)!.segment.length];
  if (b - a <= MAX) return tidy(text.slice(a, b));
  const [x, y] = [Math.max(a, from - 250), Math.min(b, to + 250)];
  // Cut at spaces, never inside a word.
  const cut = text.slice(x, y).replace(x > a ? /^\S*\s/ : /^/, '').replace(y < b ? /\s\S*$/ : /$/, '');
  return `${x > a ? '…' : ''}${tidy(cut)}${y < b ? '…' : ''}`.slice(0, MAX + 2);
}

const BLOCK = 'p,li,blockquote,dd,dt,td,th,h1,h2,h3,h4,h5,h6,figcaption,pre,div,section,article,body';
/** The words around a selection. `layer`: a PDF page's text, whose pieces are lines without spaces between them. */
export function nearby(range: Range, lang?: string | null, layer?: Element): Near {
  const at = range.startContainer instanceof Element || range.startContainer.nodeType === 1 ? (range.startContainer as Element) : range.startContainer.parentElement;
  const root = layer ?? at?.closest(BLOCK) ?? at;
  if (!root) return { sentence: '', paragraph: '' };
  const walk = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const gap = layer ? ' ' : '';
  let text = '';
  let from = -1;
  while (walk.nextNode()) {
    const n = walk.currentNode as Text;
    if (n.parentElement?.closest('script,style,rt,rp')) continue;
    if (n === range.startContainer) from = text.length + range.startOffset;
    text += n.data + gap;
  }
  const picked = range.toString();
  if (from < 0) from = Math.max(0, text.indexOf(picked));
  return { sentence: sentenceAt(text, from, Math.min(text.length, from + Math.max(1, picked.length)), lang), paragraph: layer ? '' : tidy(text) };
}

/** The sentence in three parts, with the word in the middle, to mark it. */
export function split(sentence: string, word: string): [string, string, string] {
  const i = sentence.toLowerCase().indexOf(word.toLowerCase());
  return i < 0 ? [sentence, '', ''] : [sentence.slice(0, i), sentence.slice(i, i + word.length), sentence.slice(i + word.length)];
}

/** A text file Anki imports as it is: it says itself how it is made up. Quotes and tabs can't break a row. */
export function forAnki(words: SavedWord[]): string {
  const cell = (s: string) => `"${s.replace(/\s+/g, ' ').replace(/"/g, '""')}"`;
  return ['#separator:tab', '#html:false', '#columns:Front\tBack\tSentence\tBook', ...words.map((w) => [w.word, w.meaning, w.sentence, w.title ?? ''].map(cell).join('\t'))].join('\n') + '\n';
}
