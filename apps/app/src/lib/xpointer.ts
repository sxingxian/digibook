/**
 * KOReader's way of writing a place in an EPUB: /body/DocFragment[3]/body/div/p[4].0 is the fourth paragraph in the
 * third file of the book. Down to the element, not the letter: the two apps don't split text the same way.
 */
const isElement = (n: Node): n is Element => n.nodeType === 1;
const same = (el: Element) => [...(el.parentElement?.children ?? [])].filter((x) => x.localName === el.localName);

export function toXPointer(index: number, range: Range): string | null {
  const from = range.startContainer;
  let el: Element | null = isElement(from) ? ((from.childNodes[range.startOffset] as Element | undefined)?.nodeType === 1 ? (from.childNodes[range.startOffset] as Element) : from) : from.parentElement;
  const steps: string[] = [];
  for (; el && el.localName !== 'body'; el = el.parentElement) {
    const all = same(el);
    steps.unshift(all.length > 1 ? `${el.localName}[${all.indexOf(el) + 1}]` : el.localName);
  }
  return el ? `${[`/body/DocFragment[${index + 1}]/body`, ...steps].join('/')}.0` : null;
}

/** The file of the book it points into (from 0), and the nearest element there is to it. */
export function fromXPointer(xpointer: string): { index: number; find: (doc: Document) => Element } | null {
  const m = /^\/body\/DocFragment(?:\[(\d+)\])?(?:\/body)?(.*)$/.exec(xpointer);
  if (!m) return null;
  return {
    index: Number(m[1] ?? 1) - 1,
    find(doc) {
      let at: Element = doc.body ?? doc.documentElement;
      for (const step of m[2]!.replace(/\.\d+$/, '').split('/').filter(Boolean)) {
        const s = /^([\w-]+)(?:\[(\d+)\])?$/.exec(step);
        const next = s && [...at.children].filter((x) => x.localName === s[1])[Number(s[2] ?? 1) - 1];
        if (!next) break;
        at = next;
      }
      return at;
    },
  };
}
