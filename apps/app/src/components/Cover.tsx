import { useRef, useState } from 'react';
import { statusOf, type Book, type Status } from '../lib/books';
import { inPages } from '../lib/formats';
import { hueOf } from '../lib/room';

/** The book's own cover when it has one; otherwise a cloth binding with the title. Until the picture arrives, its title stands in on a pale block. The ribbon marks books in progress. */
export function Cover({ book, ribbon = true }: { book: Pick<Book, 'id' | 'title' | 'authors' | 'format' | 'hasCover' | 'progress'> & { readingStatus?: Status | null; /** Where the picture is, when the book isn't in the library. */ src?: string }; ribbon?: boolean }) {
  const [here, setHere] = useState(false);
  const born = useRef(performance.now());
  const [missing, setMissing] = useState(false); // Offline, the picture may not load: the cloth cover stands in.
  const picture = book.hasCover && !missing;
  return (
    <div className={`cover${inPages(book.format) ? ' pdf' : ''}${picture && !here ? ' wait' : ''}`} data-cover={book.id} style={{ '--h': hueOf(book.id) } as React.CSSProperties} aria-hidden="true">
      {!(picture && here) && (
        <>
          <b>{book.title}</b>
          {book.authors && <small>{book.authors}</small>}
        </>
      )}
      {picture && (
        <img
          src={book.src ?? `/api/books/${book.id}/cover`}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setMissing(true)}
          onLoad={(e) => {
            setHere(true);
            // A picture that took a while fades in; one the browser already had just shows.
            if (performance.now() - born.current > 150) e.currentTarget.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
          }}
        />
      )}
      {ribbon && Boolean(book.progress) && statusOf(book) === 'reading' && <span className="rb" />}
    </div>
  );
}
