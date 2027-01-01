/** The words up to where the reader is, for "The story so far". Nothing after their page is ever gathered. */

const BLOCK = /^(p|div|h[1-6]|li|blockquote|section|article|tr|dt|dd|pre|figcaption|br|hr)$/;
const SKIP = /^(script|style|rt|rp|head|svg|math)$/;

/** The text of a page or part of one, a line for each paragraph. */
export function textOf(root: Node): string {
  let out = '';
  const walk = (n: Node) => {
    if (n.nodeType === 3) return void (out += n.nodeValue!.replace(/\s+/g, ' '));
    const name = (n as Element).localName ?? '';
    if (SKIP.test(name)) return;
    const block = BLOCK.test(name);
    if (block) out += '\n';
    n.childNodes.forEach(walk);
    if (block) out += '\n';
  };
  walk(root);
  return out
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n');
}

/** From the top of a chapter to the end of what is on screen. */
export function textUpTo(range: Range): string {
  const doc = range.startContainer.ownerDocument!;
  const before = doc.createRange();
  before.setStart(doc.body ?? doc.documentElement, 0);
  before.setEnd(range.endContainer, range.endOffset);
  return textOf(before.cloneContents());
}

/** What goes in one request. The API takes a little more (routes/help.ts). */
export const ROOM = 56_000;
const PIECE = 1400;

/**
 * A long book does not fit in one request. The start and the latest pages always go. The rest of the room is for pieces
 * spread evenly between them or, for a question, the pieces that share the most uncommon words with it. Always in order.
 */
export function fit(text: string, question = '', room = ROOM): { text: string; whole: boolean } {
  if (text.length <= room) return { text, whole: true };
  const pieces: string[] = [];
  let now = '';
  for (const line of text.split('\n').flatMap((l) => l.match(new RegExp(`[^]{1,${PIECE}}`, 'g')) ?? [])) {
    if (now && now.length + line.length > PIECE) {
      pieces.push(now);
      now = '';
    }
    now += (now && '\n') + line;
  }
  if (now) pieces.push(now);

  const GAP = 8; // "\n[...]\n", counted for every piece.
  const keep = new Set<number>();
  let left = room;
  const take = (i: number) => {
    const size = pieces[i]!.length + GAP;
    if (keep.has(i) || size > left) return false;
    keep.add(i);
    left -= size;
    return true;
  };
  for (let i = 0; i < pieces.length && left > room * 0.88 && take(i); i++);
  for (let i = pieces.length - 1; i >= 0 && left > room * 0.55 && take(i); i--);

  const words = new Set(question.toLocaleLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);
  if (words.size) {
    const lower = pieces.map((p) => p.toLocaleLowerCase());
    const weight = [...words].map((w) => [w, Math.log(pieces.length / (1 + lower.filter((p) => p.includes(w)).length))] as const);
    const score = lower.map((p) => weight.reduce((n, [w, by]) => n + (p.includes(w) ? Math.max(by, 0) : 0), 0));
    score
      .map((s, i) => [s, i] as const)
      .filter(([s]) => s > 0)
      .sort((a, b) => b[0] - a[0] || b[1] - a[1])
      .forEach(([, i]) => take(i));
  }
  const rest = pieces.map((_, i) => i).filter((i) => !keep.has(i));
  const size = text.length / pieces.length + GAP;
  const step = Math.max(1, rest.length / Math.max(1, Math.floor(left / size)));
  for (let i = step / 2; i < rest.length; i += step) take(rest[Math.floor(i)]!);

  let out = '';
  let last = -1;
  for (const i of [...keep].sort((a, b) => a - b)) {
    if (out) out += i === last + 1 ? '\n' : '\n[...]\n';
    out += pieces[i];
    last = i;
  }
  return { text: out, whole: false };
}

/** "Name: who they are", a line each, as the AI was asked to write them. Anything else is left as a plain line. */
export const peopleIn = (text: string) =>
  text
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim())
    .filter((l) => l && !/^none\.?$/i.test(l))
    .map((l) => {
      const at = l.indexOf(':');
      return at > 0 && at < 60 ? { name: l.slice(0, at).trim(), who: l.slice(at + 1).trim() } : { name: '', who: l };
    });
