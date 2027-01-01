import { finished, type Book } from './books';

export const SORTS = { read: 'Recently read', added: 'Date added', title: 'Title', author: 'Author', series: 'Series', nearly: 'Nearly finished' } as const;
export type Sort = keyof typeof SORTS;

const time = (s: string | null) => (s ? new Date(s).getTime() : 0);
const words = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
/** "The Time Machine" files under T for Time, as on a library shelf. */
const filed = (title: string) => title.replace(/^(the|a|an)\s+/i, '');
/** Books being read come first, the furthest along on top; then unread; then finished. */
const near = (b: Book) => (finished(b) ? -1 : (b.progress ?? 0));

export function sortBooks(books: Book[], by: Sort): Book[] {
  const title = (a: Book, b: Book) => words.compare(filed(a.title), filed(b.title));
  const order: Record<Sort, (a: Book, b: Book) => number> = {
    read: (a, b) => time(b.readAt) - time(a.readAt) || time(b.createdAt) - time(a.createdAt),
    added: (a, b) => time(b.createdAt) - time(a.createdAt),
    title,
    // Books without an author go last.
    author: (a, b) => Number(!a.authors) - Number(!b.authors) || words.compare(a.authors, b.authors) || title(a, b),
    // By series, each in its own order; books outside a series after them.
    series: (a, b) => Number(!a.series) - Number(!b.series) || words.compare(a.series ?? '', b.series ?? '') || (a.seriesIndex ?? 1e9) - (b.seriesIndex ?? 1e9) || title(a, b),
    nearly: (a, b) => near(b) - near(a) || title(a, b),
  };
  return [...books].sort(order[by]);
}
