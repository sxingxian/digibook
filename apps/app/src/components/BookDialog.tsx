import { api, ApiError, formatBytes, formatDateTime } from '@digibook/ui';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { DownloadIcon, OfflineIcon } from '../icons';
import { keepOffline, type OpenedBook } from '../lib/books';
import { createCollection, download, fileName, listCollections, setInCollection, type Collection } from '../lib/library';
import { getOffline, OFFLINE_DAYS, removeOffline } from '../lib/offline';
import { go } from '../router';
import { Cover } from './Cover';

/** Book details: title and authors, collections, offline copy, download, delete. */
export function BookDialog({ book, userId, onClose, onSaved }: { book: OpenedBook; userId: string; onClose: () => void; onSaved: (p: { title: string; authors: string }) => void }) {
  const [title, setTitle] = useState(book.title);
  const [authors, setAuthors] = useState(book.authors);
  const [collections, setCollections] = useState<Collection[] | null>(null);
  const [newCol, setNewCol] = useState('');
  const [offlineUntil, setOfflineUntil] = useState<number | null>(null);
  const [saving, setSaving] = useState<number | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => {
    first.current?.focus();
    void listCollections().then(setCollections, () => setCollections([]));
    void getOffline(book.id, userId).then((r) => setOfflineUntil(r?.expiresAt ?? null), () => {});
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', esc);
    return () => removeEventListener('keydown', esc);
  }, [onClose, book.id, userId]);

  const fail = (err: unknown, fallback: string) => setError(err instanceof ApiError ? err.message : fallback);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api(`/books/${book.id}`, { method: 'PATCH', body: { title: title.trim(), authors: authors.trim() } });
      onSaved({ title: title.trim(), authors: authors.trim() });
      onClose();
    } catch (err) {
      fail(err, 'Not saved. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function toggleCollection(c: Collection, on: boolean) {
    setCollections((all) => all!.map((x) => (x.id === c.id ? { ...x, bookIds: on ? [...x.bookIds, book.id] : x.bookIds.filter((b) => b !== book.id) } : x)));
    await setInCollection(c.id, book.id, on).catch((err) => fail(err, 'Not saved. Try again.'));
  }

  async function addCollection(e: { preventDefault(): void }) {
    e.preventDefault();
    const name = newCol.trim();
    if (!name) return;
    try {
      const c = await createCollection(name);
      await setInCollection(c.id, book.id, true);
      setCollections((all) => [...(all ?? []), { ...c, bookIds: [book.id] }]);
      setNewCol('');
    } catch (err) {
      fail(err, 'The collection was not created.');
    }
  }

  async function toggleOffline() {
    setError(null);
    if (offlineUntil) {
      await removeOffline(book.id);
      setOfflineUntil(null);
      return;
    }
    setSaving(0);
    try {
      await keepOffline(book.id, userId, setSaving);
      setOfflineUntil(Date.now() + OFFLINE_DAYS * 86400_000);
    } catch (err) {
      fail(err, 'This book could not be kept offline. Your browser may be out of space.');
    } finally {
      setSaving(null);
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await api(`/books/${book.id}`, { method: 'DELETE' });
      await removeOffline(book.id).catch(() => {});
      go('/', true);
    } catch (err) {
      fail(err, 'Not deleted. Try again.');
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

        <fieldset className="cols">
          <legend>Collections</legend>
          {collections?.map((c) => (
            <label key={c.id} className="check">
              <input type="checkbox" checked={c.bookIds.includes(book.id)} onChange={(e) => void toggleCollection(c, e.target.checked)} />
              {c.name}
            </label>
          ))}
          <span className="newcol">
            <label className="sr" htmlFor="bd-nc">
              New collection
            </label>
            <input
              id="bd-nc"
              className="input"
              placeholder="New collection"
              maxLength={80}
              value={newCol}
              onChange={(e) => setNewCol(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void addCollection(e)}
            />
            <button className="btn" type="button" disabled={!newCol.trim()} onClick={(e) => void addCollection(e)}>
              Add
            </button>
          </span>
        </fieldset>

        <div className="li tight">
          <div className="tx">
            <p>Keep on this device</p>
            <span>{offlineUntil ? `Opens without a connection until ${new Date(offlineUntil).toLocaleDateString()}.` : `Read without a connection for ${OFFLINE_DAYS} days. The copy stays encrypted.`}</span>
          </div>
          <button className="btn" type="button" disabled={saving !== null} onClick={() => void toggleOffline()}>
            <OfflineIcon />
            {saving !== null ? `${Math.round(saving * 100)}%` : offlineUntil ? 'Remove' : 'Keep offline'}
          </button>
        </div>
        <div className="li tight">
          <div className="tx">
            <p>Original file</p>
            <span>Download the {book.format.toUpperCase()} to keep or move it. It is decrypted on this device.</span>
          </div>
          <button className="btn" type="button" onClick={() => download(book.file, fileName(title || book.title, book.format))}>
            <DownloadIcon />
            Download
          </button>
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
        {confirming && <p className="meta">This removes the book, its file, your highlights and your reading position. It can't be undone.</p>}
      </form>
    </div>
  );
}
