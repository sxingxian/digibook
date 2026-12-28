import { useState } from 'react';
import type { Book } from '../lib/books';
import { hueOf } from '../lib/room';

/** The book's own cover when it has one; otherwise a cloth binding with the title. The ribbon marks books in progress. */
export function Cover({ book, ribbon = true }: { book: Pick<Book, 'id' | 'title' | 'authors' | 'format' | 'hasCover' | 'progress'>; ribbon?: boolean }) {
  const [missing, setMissing] = useState(false); // Offline, the picture may not load: the cloth cover stands in.
  return (
    <div className={`cover${book.format === 'pdf' ? ' pdf' : ''}`} style={{ '--h': hueOf(book.id) } as React.CSSProperties} aria-hidden="true">
      {book.hasCover && !missing ? (
        <img src={`/api/books/${book.id}/cover`} alt="" loading="lazy" decoding="async" onError={() => setMissing(true)} />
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
