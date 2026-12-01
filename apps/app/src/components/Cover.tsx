import type { Book } from '../lib/books';

const hue = (id: string) => [...id].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 7);

/** The book's own cover when it has one; otherwise a cloth binding with the title. The ribbon marks books in progress. */
export function Cover({ book, ribbon = true }: { book: Pick<Book, 'id' | 'title' | 'authors' | 'format' | 'hasCover' | 'progress'>; ribbon?: boolean }) {
  return (
    <div className={`cover${book.format === 'pdf' ? ' pdf' : ''}`} style={{ '--h': hue(book.id) } as React.CSSProperties} aria-hidden="true">
      {book.hasCover ? (
        <img src={`/api/books/${book.id}/cover`} alt="" loading="lazy" decoding="async" />
      ) : (
        <>
          <b>{book.title}</b>
          {book.authors && <small>{book.authors}</small>}
        </>
      )}
      {ribbon && book.progress !== null && book.progress > 0 && book.progress < 0.995 && <span className="rb" />}
    </div>
  );
}
