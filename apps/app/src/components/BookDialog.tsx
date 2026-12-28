import { api, ApiError, formatBytes, formatDateTime } from '@digibook/ui';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CloseIcon } from '../icons';
import { keepOffline, openBook, type OpenedBook } from '../lib/books';
import { createCollection, download, fileName, listCollections, setInCollection, type Collection } from '../lib/library';
import { getOffline, OFFLINE_DAYS, removeOffline } from '../lib/offline';
import { removePlace } from '../lib/place';
import { Cover } from './Cover';

/** The file is there when the book is open; from the library it is fetched only if asked for. */
type Details = Pick<OpenedBook, 'id' | 'format' | 'title' | 'authors' | 'hasCover' | 'source' | 'createdAt' | 'progress' | 'size'> & { file?: File };

/** Book details: title and authors, collections, offline copy, download, delete. */
export function BookDialog({
  book,
  userId,
  onClose,
  onSaved,
  onDeleted,
}: {
  book: Details;
  userId: string;
  onClose: () => void;
  onSaved: (p: { title: string; authors: string }) => void;
  onDeleted: () => void;
}) {
  const [title, setTitle] = useState(book.title);
  const [authors, setAuthors] = useState(book.authors);
  const [collections, setCollections] = useState<Collection[] | null>(null);
  const [newCol, setNewCol] = useState('');
  const [offlineUntil, setOfflineUntil] = useState<number | null>(null);
  const [saving, setSaving] = useState<number | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fetching, setFetching] = useState(false);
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
      removePlace(book.id);
      onDeleted();
    } catch (err) {
      fail(err, 'Not deleted. Try again.');
      setBusy(false);
    }
  }

  async function saveFile() {
    setError(null);
    setFetching(true);
    try {
      download(book.file ?? (await openBook(book.id, userId)).file, fileName(title || book.title, book.format));
    } catch (err) {
      fail(err, 'Not downloaded. Try again.');
    } finally {
      setFetching(false);
    }
  }

  return (
    <div className="dialog side" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form className="panel" role="dialog" aria-modal="true" aria-labelledby="bd-h" onSubmit={save}>
        <div className="sheethead">
          <h2 id="bd-h">Book details</h2>
          <button className="icon" type="button" aria-label="Close" onClick={onClose}>
            <CloseIcon />
          </button>
        </div>
        <div className="head">
          <Cover book={book} ribbon={false} />
          <p className="meta">
            {book.format.toUpperCase()}, {formatBytes(book.size)}
            <br />
            {book.source}, encrypted
            <br />
            Added {formatDateTime(book.createdAt)}
          </p>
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
            <button key={c.id} type="button" className="chip" aria-pressed={c.bookIds.includes(book.id)} onClick={() => void toggleCollection(c, !c.bookIds.includes(book.id))}>
              {c.name}
            </button>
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
            <button className="btn line" type="button" disabled={!newCol.trim()} onClick={(e) => void addCollection(e)}>
              Add
            </button>
          </span>
        </fieldset>

        <div className="li">
          <div className="tx">
            <p>Keep on this device</p>
            <span>
              {saving !== null
                ? `Saving, ${Math.round(saving * 100)}%`
                : offlineUntil
                  ? `Opens without a connection until ${new Date(offlineUntil).toLocaleDateString()}.`
                  : `Read without a connection for ${OFFLINE_DAYS} days. The copy stays encrypted.`}
            </span>
          </div>
          <button className="sw2" type="button" role="switch" aria-checked={Boolean(offlineUntil) || saving !== null} aria-label="Keep on this device" disabled={saving !== null} onClick={() => void toggleOffline()} />
        </div>
        <div className="li">
          <div className="tx">
            <p>Original file</p>
            <span>Decrypted on this device.</span>
          </div>
          <button className="btn line" type="button" disabled={fetching} onClick={() => void saveFile()}>
            {fetching ? 'Downloading…' : 'Download'}
          </button>
        </div>

        {error && <p className="error">{error}</p>}
        {confirming && <p className="meta">This removes the book, its file, your highlights and your reading position. It can't be undone.</p>}
        <div className="book-actions">
          {confirming ? (
            <>
              <button className="btn danger" type="button" disabled={busy} onClick={remove}>
                Delete for good
              </button>
              <button className="btn line" type="button" onClick={() => setConfirming(false)}>
                Keep it
              </button>
            </>
          ) : (
            <>
              <button className="btn pri" type="submit" disabled={busy || !title.trim()}>
                Save changes
              </button>
              <button className="btn line" type="button" onClick={() => setConfirming(true)}>
                Delete book
              </button>
            </>
          )}
        </div>
      </form>
    </div>
  );
}
