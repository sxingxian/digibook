/** Going from an ebook to its audiobook and back: the chapter, how far into it, and how far into the whole. */
export interface Swap {
  chapter: string;
  within: number;
  of: number;
}
export const placeQuery = (p: Swap) => new URLSearchParams({ chapter: p.chapter.slice(0, 200), in: p.within.toFixed(4), of: p.of.toFixed(4) }).toString();
export function readPlace(search: string): Swap | null {
  const q = new URLSearchParams(search);
  const part = (k: string) => Math.min(1, Math.max(0, Number(q.get(k)) || 0));
  return q.has('of') ? { chapter: (q.get('chapter') ?? '').slice(0, 200), within: part('in'), of: part('of') } : null;
}

export interface Placed {
  label: string;
  /** 0 to 1 of the whole book. */
  start: number;
}
/** The contents as places in the book, in order. Entries inside a chapter's own file are left to the chapter. */
export async function placesOf(book: FoliateBook, starts: number[]): Promise<Placed[]> {
  const out: Placed[] = [];
  const seen = new Set<number>();
  const walk = async (items?: FoliateTocItem[] | null) => {
    for (const t of items ?? []) {
      const to = await Promise.resolve(book.resolveHref?.(t.href)).catch(() => null);
      if (to && !seen.has(to.index) && starts[to.index] !== undefined) {
        seen.add(to.index);
        out.push({ label: t.label?.trim() ?? '', start: starts[to.index]! });
      }
      await walk(t.subitems);
    }
  };
  await walk(book.toc);
  return out.sort((a, b) => a.start - b.start);
}
/** Where a place in the whole book is, by chapter. */
export function swapFrom(places: Placed[], f: number): Swap {
  const i = places.findLastIndex((p) => p.start <= f + 1e-6);
  if (i < 0) return { chapter: '', within: 0, of: f };
  const end = places[i + 1]?.start ?? 1;
  return { chapter: places[i]!.label, within: end > places[i]!.start ? (f - places[i]!.start) / (end - places[i]!.start) : 0, of: f };
}
