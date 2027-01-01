import { api, ApiError, formatBytes, formatDateTime, Working } from '@digibook/ui';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CloseIcon, FamilyIcon } from '../icons';
import { minutes } from '../views/Reading';
import { inPages, isAudio } from '../lib/formats';
import { keepAudio, wholeAudio } from '../lib/listen';
import { cachedBooks, keepOffline, openBook, STATUSES, statusOf, updateBook, type OpenedBook, type Status } from '../lib/books';
import { createCollection, download, fileName, listCollections, setInCollection, type Collection } from '../lib/library';
import { removeNotes } from '../lib/notes';
import { listOffline, OFFLINE_DAYS, removeOffline } from '../lib/offline';
import { removePlace } from '../lib/place';
import { ofBytes } from '../lib/wait';
import { ShareSheet } from './FamilyPanel';
import { Progress } from './Bits';
import { Cover } from './Cover';

/** The file is there when the book is open; from the library it is fetched only if asked for. */
type Details = Pick<OpenedBook, 'id' | 'format' | 'title' | 'authors' | 'hasCover' | 'source' | 'createdAt' | 'progress' | 'size' | 'series' | 'seriesIndex' | 'readingStatus'> & { file?: File; audio?: { duration: number; ebookId: string | null } | null; sharedBy?: string | null };

/** Book details: title, authors, series, tags, reading status, offline copy, download, delete. */
export function BookDialog({
  book,
  userId,
  onClose,
  onSaved,
  onDeleted,
  onLink,
  family,
}: {
  book: Details;
  userId: string;
  onClose: () => void;
  onSaved: (p: { title: string; authors: string; series: string | null; seriesIndex: number | null; readingStatus: Status | null }) => void;
  onDeleted: () => void;
  onLink?: (ebookId: string | null) => void;
  /** The reader can share books with their family. */
  family?: boolean;
}) {
  const [sharing, setSharing] = useState(false);
  const mine = !book.sharedBy;
  const [title, setTitle] = useState(book.title);
  const [authors, setAuthors] = useState(book.authors);
  const [series, setSeries] = useState(book.series ?? '');
  const [number, setNumber] = useState(book.seriesIndex?.toString() ?? '');
  const [status, setStatus] = useState<Status>(() => statusOf(book));
  const [collections, setCollections] = useState<Collection[] | null>(null);
  const [newCol, setNewCol] = useState('');
  const [offlineUntil, setOfflineUntil] = useState<number | null>(null);
  const [saving, setSaving] = useState<number | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fetching, setFetching] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ebook, setEbook] = useState(book.audio?.ebookId ?? '');
  const [ebooks] = useState(() => (book.audio ? (cachedBooks() ?? []).filter((b) => !isAudio(b.format) && !inPages(b.format)).sort((a, b) => a.title.localeCompare(b.title)) : []));
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => {
    first.current?.focus();
    void listCollections().then(setCollections, () => setCollections([]));
    void listOffline(userId).then((all) => setOfflineUntil(all.get(book.id) ?? null), () => {});
  }, [book.id, userId]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && !sharing && onClose();
    addEventListener('keydown', esc);
    return () => removeEventListener('keydown', esc);
  }, [onClose, sharing]);

  const fail = (err: unknown, fallback: string) => setError(err instanceof ApiError ? err.message : fallback);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const n = parseFloat(number.replace(',', '.'));
      const name = series.trim() || null;
      const patch = {
        title: title.trim(),
        authors: authors.trim(),
        series: name,
        seriesIndex: name && Number.isFinite(n) && n >= 0 ? Math.min(n, 100_000) : null,
        // Left alone, it goes on following the reading position.
        readingStatus: status === statusOf(book) ? (book.readingStatus ?? null) : status,
      };
      await updateBook(book.id, book.audio && ebook !== (book.audio.ebookId ?? '') ? { ...patch, ebookId: ebook || null } : patch);
      if (book.audio) onLink?.(ebook || null);
      onSaved(patch);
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
      fail(err, 'The tag was not created.');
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
      await (book.audio ? keepAudio : keepOffline)(book.id, userId, setSaving);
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
      await removeNotes(book.id).catch(() => {});
      removePlace(book.id);
      onDeleted();
    } catch (err) {
      fail(err, 'Not deleted. Try again.');
      setBusy(false);
    }
  }

  async function saveFile() {
    setError(null);
    setFetching(0);
    try {
      download(book.audio ? (await wholeAudio(book.id, userId, setFetching)).file : book.file ?? (await openBook(book.id, userId, { onProgress: setFetching })).file, fileName(title || book.title, book.format));
    } catch (err) {
      fail(err, 'Not downloaded. Try again.');
    } finally {
      setFetching(null);
    }
  }

  return (
    <>
      <div className="dialog side" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
        <form className="panel" role="dialog" aria-modal="true" aria-labelledby="bd-h" onSubmit={save}>
          <div className="sheethead">
            <h2 id="bd-h">{mine ? 'Book details' : book.title}</h2>
            {mine && family && (
              <button className="icon" type="button" aria-label="Share with family" aria-haspopup="dialog" onClick={() => setSharing(true)}>
                <FamilyIcon />
              </button>
            )}
            <button className="icon" type="button" aria-label="Close" onClick={onClose}>
              <CloseIcon />
            </button>
          </div>
          <div className="head">
            <Cover book={book} ribbon={false} />
            <p className="meta">
              {book.format.toUpperCase()}, {formatBytes(book.size)}
              {book.audio && `, ${minutes(book.audio.duration / 60)}`}
              <br />
              {mine ? `${book.source}, encrypted` : `Shared by ${book.sharedBy}`}
              <br />
              Added {formatDateTime(book.createdAt)}
            </p>
          </div>
          {mine && (
            <>
              <div className="field">
                <label htmlFor="bd-t">Title</label>
                <input id="bd-t" ref={first} className="input" required maxLength={500} value={title} onChange={(e) => setTitle(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="bd-a">Authors</label>
                <input id="bd-a" className="input" maxLength={500} value={authors} onChange={(e) => setAuthors(e.target.value)} />
              </div>

              <div className="fields">
                <div className="field">
                  <label htmlFor="bd-s">Series</label>
                  <input id="bd-s" className="input" maxLength={200} value={series} onChange={(e) => setSeries(e.target.value)} />
                </div>
                <div className="field num">
                  <label htmlFor="bd-n">Number</label>
                  <input id="bd-n" className="input" inputMode="decimal" maxLength={8} disabled={!series.trim()} value={number} onChange={(e) => setNumber(e.target.value.replace(/[^\d.,]/g, ''))} />
                </div>
              </div>

              {book.audio && ebooks.length > 0 && (
                <div className="field">
                  <label htmlFor="bd-e">Ebook of the same book</label>
                  <select id="bd-e" className="input" value={ebook} onChange={(e) => setEbook(e.target.value)}>
                    <option value="">None</option>
                    {ebooks.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.title}
                      </option>
                    ))}
                  </select>
            </div>
          )}

          <fieldset className="cols">
            <legend>Status</legend>
            <div className="seg">
              {STATUSES.map(([s, label]) => (
                <button key={s} type="button" aria-pressed={status === s} onClick={() => setStatus(s)}>
                  {label}
                </button>
              ))}
            </div>
          </fieldset>
      
    </>
        )}

        <fieldset className="cols">
          <legend>Tags</legend>
          {collections?.map((c) => (
            <button key={c.id} type="button" className="chip" aria-pressed={c.bookIds.includes(book.id)} onClick={() => void toggleCollection(c, !c.bookIds.includes(book.id))}>
              {c.name}
            </button>
          ))}
          <span className="newcol">
            <label className="sr" htmlFor="bd-nc">
              New tag
            </label>
            <input
              id="bd-nc"
              className="input"
              placeholder="New tag"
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
                ? `Downloading, ${ofBytes(saving, book.size)}`
                : offlineUntil
                  ? `Opens without a connection until ${new Date(offlineUntil).toLocaleDateString()}.`
                  : `${book.audio ? 'Listen' : 'Read'} without a connection for ${OFFLINE_DAYS} days. The copy stays encrypted.`}
            </span>
            {saving !== null && <Progress value={saving} label="Downloading" />}
          </div>
          <button className="sw2" type="button" role="switch" aria-checked={Boolean(offlineUntil) || saving !== null} aria-label="Keep on this device" disabled={saving !== null} onClick={() => void toggleOffline()} />
        </div>
        {mine && (
          <div className="li">
            <div className="tx">
              <p>Original file</p>
              <span>{fetching === null ? 'Decrypted on this device.' : `Downloading, ${ofBytes(fetching, book.size)}`}</span>
              {fetching !== null && <Progress value={fetching} label="Downloading" />}
            </div>
            <button className="btn line" type="button" disabled={fetching !== null} onClick={() => void saveFile()}>
              <Working on={fetching !== null} label="Downloading">
                Download
              </Working>
            </button>
          </div>
        )}

        {error && <p className="error">{error}</p>}
        {confirming && <p className="meta">This removes the book, its file, your highlights and your reading position. It can't be undone.</p>}
        {mine && (
          <div className="book-actions">
            {confirming ? (
              <>
                <button className="btn danger" type="button" disabled={busy} onClick={remove}>
                  <Working on={busy} label="Deleting">
                    Delete for good
                  </Working>
                </button>
                <button className="btn line" type="button" onClick={() => setConfirming(false)}>
                  Keep it
                </button>
              </>
            ) : (
              <>
                <button className="btn pri" type="submit" disabled={busy || !title.trim()}>
                  <Working on={busy} label="Saving">
                    Save changes
                  </Working>
                </button>
                <button className="btn line" type="button" onClick={() => setConfirming(true)}>
                  Delete book
                </button>
              </>
            )}
          </div>
        )}
      </form>
    </div>
    {sharing && <ShareSheet bookId={book.id} onClose={() => setSharing(false)} />}
    </>
  );
}
