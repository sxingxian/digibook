import { useEffect, useMemo, useRef, useState } from 'react';
import type { Me } from '../App';
import { Cover } from '../components/Cover';
import { LibrarySwitch } from '../components/LibrarySwitch';
import { Lines } from '../components/Waiting';
import { DownloadIcon, SearchIcon } from '../icons';
import { cachedBooks, listBooks, type Book } from '../lib/books';
import { listAllNotes, NOTE_COLORS, notesExportUrl, type FoundNote } from '../lib/library';
import { link } from '../router';

const place = (n: FoundNote) => [n.title, n.label].filter(Boolean).join(', ');

/** Every highlight and note, newest first, from all books. One opens the book at that line. */
export function Highlights({ me }: { me: Me }) {
  const [books, setBooks] = useState<Book[]>(() => cachedBooks() ?? []);
  const [q, setQ] = useState('');
  const [book, setBook] = useState('');
  const [list, setList] = useState<FoundNote[] | null>(null);
  const [counts, setCounts] = useState<Map<string, number>>(new Map());
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  const more = useRef<HTMLDivElement>(null);
  useEffect(() => void listBooks().then(setBooks, () => {}), []);

  // Asked a moment after the last key, and an older answer never replaces a newer one.
  useEffect(() => {
    let live = true;
    setNext(null); // The old list has ended: nothing more of it may be added.
    const t = setTimeout(
      () =>
        void listAllNotes({ q: q.trim(), book }).then(
          (r) => {
            if (!live) return;
            setList(r.notes);
            setNext(r.next);
            setError(null);
            if (r.counts) setCounts(new Map(r.counts.map((c) => [c.bookId, c.n])));
          },
          (e: Error) => live && setError(e.message),
        ),
      q ? 250 : 0,
    );
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, book, again]);

  // The next ones come as the end of the list gets near.
  useEffect(() => {
    if (!next || !more.current) return;
    let live = true;
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e?.isIntersecting) return;
        io.disconnect();
        void listAllNotes({ q: q.trim(), book, after: next }).then(
          (r) => live && (setList((l) => [...(l ?? []), ...r.notes]), setNext(r.next)),
          (e: Error) => live && (setError(e.message), setNext(null)),
        );
      },
      { rootMargin: '600px' },
    );
    io.observe(more.current);
    return () => {
      live = false;
      io.disconnect();
    };
  }, [next, q, book]);

  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const marked = useMemo(() => books.filter((b) => counts.has(b.id)).sort((a, b) => a.title.localeCompare(b.title)), [books, counts]);

  return (
    <main className="scroll hl">
      <div className="headline">
        <h1>Highlights</h1>
        <label className="search">
          <SearchIcon />
          <span className="sr">Search your highlights</span>
          <input type="search" placeholder="Search words or notes" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        {total > 0 && (
          <a className="icon" href={notesExportUrl('md', book || undefined)} download aria-label={`Download ${book ? 'these' : 'all'} as Markdown`} title="Download as Markdown">
            <DownloadIcon />
          </a>
        )}
      </div>
      <LibrarySwitch on="highlights" me={me} />
      {error && (
        <div className="again">
          <p className="error">{error}</p>
          <button className="btn line" type="button" onClick={() => setAgain(again + 1)}>
            Try again
          </button>
        </div>
      )}
      {!list && !error && <Lines n={6} label="Loading your highlights" />}
      {list && total === 0 && (
        <div className="empty">
          <h2>Nothing highlighted yet</h2>
          <p>Select text in a book and pick a colour. It shows up here, with your notes.</p>
        </div>
      )}
      {list && total > 0 && (
        <div className="hlcols">
          {marked.length > 1 && (
            <nav className="hlbooks" aria-label="Books with highlights">
              <button type="button" aria-pressed={!book} onClick={() => setBook('')}>
                <span className="t">All books</span>
                <span className="meta">{total}</span>
              </button>
              {marked.map((b) => (
                <button key={b.id} type="button" aria-pressed={book === b.id} onClick={() => setBook(book === b.id ? '' : b.id)}>
                  <Cover book={b} ribbon={false} />
                  <span className="t">{b.title}</span>
                  <span className="meta">{counts.get(b.id)}</span>
                </button>
              ))}
            </nav>
          )}
          <div>
            <ul className="found-hl">
              {list.map((n) => (
                <li key={n.id}>
                  <a href={`/read/${n.bookId}?at=${encodeURIComponent(n.locator)}`} onClick={link}>
                    <i style={{ background: NOTE_COLORS[n.color ?? 'yellow'] }} aria-hidden="true" />
                    <span>
                      <q>{n.quote}</q>
                      {n.note && <b>{n.note}</b>}
                      <small>{place(n)}</small>
                    </span>
                  </a>
                </li>
              ))}
            </ul>
            {list.length === 0 && <p className="meta">No highlights match.</p>}
            <div ref={more} />
          </div>
        </div>
      )}
    </main>
  );
}
