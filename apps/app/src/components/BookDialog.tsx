import { api, ApiError, formatBytes, formatDateTime } from '@digibook/ui';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { OpenedBook } from '../lib/books';
import { go } from '../router';
import { Cover } from './Cover';

/** Book details: edit the title and authors, see where the file lives, or delete the book. */
export function BookDialog({ book, onClose, onSaved }: { book: OpenedBook; onClose: () => void; onSaved: (p: { title: string; authors: string }) => void }) {
  const [title, setTitle] = useState(book.title);
  const [authors, setAuthors] = useState(book.authors);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => {
    first.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', esc);
    return () => removeEventListener('keydown', esc);
  }, [onClose]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api(`/books/${book.id}`, { method: 'PATCH', body: { title: title.trim(), authors: authors.trim() } });
      onSaved({ title: title.trim(), authors: authors.trim() });
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Not saved. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await api(`/books/${book.id}`, { method: 'DELETE' });
      go('/', true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Not deleted. Try again.');
      setBusy(false);
    }
  }

  return (
    <div className="dialog" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form className="panel" role="dialog" aria-modal="true" aria-labelledby="bd-h" onSubmit={save}>
        <div className="head">
          <Cover book={{ ...book, progress: book.progress }} ribbon={false} />
          <div>
            <h2 id="bd-h">Book details</h2>
            <p className="meta">
              {book.format.toUpperCase()} · {formatBytes(book.size)}
              <br />
              Stored on {book.source}, encrypted
              <br />
              Added {formatDateTime(book.createdAt)}
            </p>
          </div>
        </div>
        <div className="field">
          <label htmlFor="bd-t">Title</label>
          <input id="bd-t" ref={first} className="input" required maxLength={500} value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="bd-a">Authors</label>
          <input id="bd-a" className="input" maxLength={500} value={authors} onChange={(e) => setAuthors(e.target.value)} />
        </div>
        {error && <p className="error">{error}</p>}
        <div className="book-actions">
          <button className="btn pri" type="submit" disabled={busy || !title.trim()}>
            Save
          </button>
          <button className="btn" type="button" onClick={onClose}>
            Close
          </button>
          <span style={{ flex: 1 }} />
          {confirming ? (
            <button className="btn danger" type="button" disabled={busy} onClick={remove}>
              Delete for good
            </button>
          ) : (
            <button className="btn" type="button" onClick={() => setConfirming(true)}>
              Delete book
            </button>
          )}
        </div>
        {confirming && <p className="meta">This removes the book, its file and your reading position. It can't be undone.</p>}
      </form>
    </div>
  );
}
