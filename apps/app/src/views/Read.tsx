import { ApiError, type Theme } from '@digibook/ui';
import { useEffect, useState } from 'react';
import type { Me } from '../App';
import { BookDialog } from '../components/BookDialog';
import { openBook, type OpenedBook } from '../lib/books';
import { setRoom } from '../lib/room';
import { go, link } from '../router';
import { EpubReader, type ReadingPrefs } from './EpubReader';
import { PdfReader } from './PdfReader';

/** Opens the book (from this device's offline copy, or a download), decrypts it here, then the reader for its format. */
export function Read({ id, me, onMe, onTheme }: { id: string; me: Me; onMe: (m: Me) => void; onTheme: (t: Theme) => void }) {
  const [book, setBook] = useState<OpenedBook | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState(false);
  const [listen] = useState(() => new URLSearchParams(location.search).has('listen'));

  useEffect(() => {
    let live = true;
    setBook(null);
    setError(null);
    openBook(id, me.id, (f) => live && setProgress(f)).then(
      (b) => {
        if (!live) return;
        setBook(b);
        void setRoom(b);
      },
      (err) => live && setError(err instanceof ApiError ? err.message : "This book couldn't be opened. Check your connection and try again."),
    );
    return () => {
      live = false;
    };
  }, [id, me.id]);

  if (!book) {
    return (
      <div className="reader" data-t="cover">
        <div className="status" role="status">
          {error ? (
            <>
              <p>{error}</p>
              <a className="btn line" href="/library" onClick={link}>
                Back to library
              </a>
            </>
          ) : (
            <>
              <p>Opening your book…</p>
              <div className="pbar">
                <i style={{ width: `${Math.max(4, progress * 100)}%` }} />
              </div>
            </>
          )}
        </div>
      </div>
    );
  }
  return (
    <>
      {book.format === 'epub' ? (
        <EpubReader book={book} listen={listen} onTheme={onTheme} onInfo={() => setInfo(true)} prefs={me.readingPrefs as Partial<ReadingPrefs>} onPrefs={(p) => onMe({ ...me, readingPrefs: { ...me.readingPrefs, ...p } })} />
      ) : (
        <PdfReader book={book} listen={listen} onInfo={() => setInfo(true)} />
      )}
      {info && <BookDialog book={book} userId={me.id} onClose={() => setInfo(false)} onSaved={(p) => setBook({ ...book, ...p })} onDeleted={() => go('/library', true)} />}
    </>
  );
}
