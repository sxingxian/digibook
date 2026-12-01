import { ApiError } from '@digibook/ui';
import { useEffect, useState } from 'react';
import { BookDialog } from '../components/BookDialog';
import { openBook, type OpenedBook } from '../lib/books';
import { link } from '../router';
import { EpubReader } from './EpubReader';
import { PdfReader } from './PdfReader';

/** Downloads the book, decrypts it on this device, then opens the reader for its format. */
export function Read({ id }: { id: string }) {
  const [book, setBook] = useState<OpenedBook | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState(false);

  useEffect(() => {
    let live = true;
    setBook(null);
    setError(null);
    openBook(id, (f) => live && setProgress(f)).then(
      (b) => live && setBook(b),
      (err) => live && setError(err instanceof ApiError ? err.message : "This book couldn't be opened. Check your connection and try again."),
    );
    return () => {
      live = false;
    };
  }, [id]);

  if (!book) {
    return (
      <div className="reader">
        <div className="status" role="status">
          {error ? (
            <>
              <p>{error}</p>
              <a className="btn" href="/" onClick={link}>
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
      {book.format === 'epub' ? <EpubReader book={book} onInfo={() => setInfo(true)} /> : <PdfReader book={book} onInfo={() => setInfo(true)} />}
      {info && <BookDialog book={book} onClose={() => setInfo(false)} onSaved={(p) => setBook({ ...book, ...p })} />}
    </>
  );
}
