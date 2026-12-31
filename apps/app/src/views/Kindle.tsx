import { api, ApiError, Spin } from '@digibook/ui';
import { useEffect, useMemo, useState } from 'react';
import type { Me } from '../App';
import { Progress } from '../components/Bits';
import { Cover } from '../components/Cover';
import { BackIcon, CheckIcon } from '../icons';
import { cachedBooks, listBooks, openBook, type Book } from '../lib/books';
import { findQuotes, type Place } from '../lib/findwords';
import { ACCEPT, isAudio } from '../lib/formats';
import { bookFor, clipId, readKindleFile, type ClippedBook } from '../lib/kindle';
import { link } from '../router';
import { QueueItem, useUploads } from './Upload';

/** One book in the highlights file, and how far placing its highlights has come. */
interface Row {
  clipped: ClippedBook;
  book: Book | null;
  state: 'idle' | 'looking' | 'ready' | 'failed' | 'saving' | 'saved';
  places?: (Place | null)[];
  message?: string;
}
const n = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;
const placed = (r: Row) => r.places?.filter(Boolean).length ?? 0;

/** The move from a Kindle: books first, then the highlights that belong in them. */
export function Kindle({ me }: { me: Me }) {
  const uploads = useUploads(me);
  const [books, setBooks] = useState<Book[]>(() => cachedBooks() ?? []);
  const added = uploads.items.filter((i) => i.state === 'added').length;
  useEffect(() => void listBooks().then((all) => setBooks(all.filter((b) => !isAudio(b.format))), () => {}), [added]);

  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const patch = (i: number, p: Partial<Row>) => setRows((all) => all && all.map((r, k) => (k === i ? { ...r, ...p } : r)));

  async function look(i: number, clipped: ClippedBook, book: Book) {
    patch(i, { book, state: 'looking', places: undefined, message: undefined });
    try {
      const opened = await openBook(book.id, me.id);
      const places = await findQuotes(opened.file, opened.format, clipped.clips);
      patch(i, { state: 'ready', places });
    } catch (e) {
      patch(i, { state: 'failed', message: e instanceof ApiError ? e.message : 'This book could not be read. Try again.' });
    }
  }

  async function read(file: File) {
    setError(null);
    const found = await readKindleFile(file).catch(() => []);
    if (!found.length) return setError('No highlights found in this file. Choose My Clippings.txt, or the HTML file the Kindle app exports.');
    const library = (await listBooks().catch(() => books)).filter((b) => !isAudio(b.format));
    const next = found.map((clipped): Row => ({ clipped, book: bookFor(clipped, library), state: 'idle' })).sort((a, b) => Number(Boolean(b.book)) - Number(Boolean(a.book)));
    setRows(next);
    // One at a time: each book is downloaded and read on this device.
    for (const [i, r] of next.entries()) if (r.book) await look(i, r.clipped, r.book);
  }

  async function save() {
    for (const [i, r] of rows!.entries()) {
      if (r.state !== 'ready' || !placed(r)) continue;
      patch(i, { state: 'saving' });
      try {
        const now = Date.now();
        const notes = [];
        for (const [k, c] of r.clipped.clips.entries()) {
          const place = r.places![k];
          if (place) notes.push({ id: await clipId(me.id, r.book!.id, c), quote: c.quote, note: c.note, color: c.color, createdAt: c.date ?? new Date(now + k).toISOString(), ...place });
        }
        for (let at = 0; at < notes.length; at += 200) await api('/notes/import', { method: 'POST', body: { bookId: r.book!.id, notes: notes.slice(at, at + 200) } });
        patch(i, { state: 'saved' });
      } catch (e) {
        patch(i, { state: 'ready', message: e instanceof ApiError ? e.message : 'Not added. Try again.' });
        return setError('Some highlights were not added. Try again, nothing is added twice.');
      }
    }
  }

  const busy = rows?.some((r) => r.state === 'looking' || r.state === 'saving') ?? false;
  const total = useMemo(() => rows?.reduce((a, r) => a + r.clipped.clips.length, 0) ?? 0, [rows]);
  const ready = rows?.filter((r) => r.state === 'ready').reduce((a, r) => a + placed(r), 0) ?? 0;
  const saved = rows?.filter((r) => r.state === 'saved').reduce((a, r) => a + placed(r), 0) ?? 0;
  const done = rows && saved > 0 && !ready && !busy;

  if (rows)
    return (
      <main className="scroll kin">
        <button className="btn line back" type="button" onClick={() => (setRows(null), setError(null))} disabled={busy}>
          <BackIcon />
          Back
        </button>
        <h1>{done ? `${n(saved, 'highlight')} added` : `${n(total, 'highlight')} found`}</h1>
        <ul className="kinbooks" aria-live="polite">
          {rows.map((r, i) => (
            <li key={i}>
              {r.book ? <Cover book={r.book} ribbon={false} /> : <span className="nocover" aria-hidden="true" />}
              <div>
                <b>{r.book?.title ?? r.clipped.title}</b>
                <span className="meta">
                  {r.message ??
                    (r.state === 'looking'
                      ? 'Looking for them in the book'
                      : r.places
                        ? `${placed(r)} placed${r.places.length > placed(r) ? `, ${r.places.length - placed(r)} not in this edition` : ''}`
                        : r.book
                          ? n(r.clipped.clips.length, 'highlight')
                          : `${n(r.clipped.clips.length, 'highlight')}, no book found`)}
                </span>
                {r.state === 'looking' && <Progress value={null} label={`Reading ${r.clipped.title}`} />}
              </div>
              {r.state === 'saving' ? (
                <Spin />
              ) : r.state === 'saved' || (r.state === 'ready' && placed(r) > 0) ? (
                <CheckIcon />
              ) : r.state === 'failed' ? (
                <button className="btn line" type="button" disabled={busy} onClick={() => void look(i, r.clipped, r.book!)}>
                  Try again
                </button>
              ) : r.book && r.state !== 'ready' ? null : (
                <select aria-label={`Book for ${r.clipped.title}`} value="" disabled={busy} onChange={(e) => void look(i, r.clipped, books.find((b) => b.id === e.target.value)!)}>
                  <option value="" disabled>
                    Pick book
                  </option>
                  {books.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.title}
                    </option>
                  ))}
                </select>
              )}
            </li>
          ))}
        </ul>
        {error && <p className="error">{error}</p>}
        {done ? (
          <a className="btn pri big" href="/library/highlights" onClick={link}>
            See your highlights
          </a>
        ) : (
          <button className="btn pri big" type="button" disabled={busy || !ready} onClick={() => void save()}>
            {ready ? `Add ${n(ready, 'highlight')}` : 'Add highlights'}
          </button>
        )}
      </main>
    );

  const noStore = uploads.sources && !uploads.sources.some((s) => s.usable);
  return (
    <main className="scroll kin">
      <a className="btn line back" href="/upload" onClick={link}>
        <BackIcon />
        Add books
      </a>
      <h1>Bring your Kindle books</h1>
      <ol className="kinsteps">
        <li>
          <b>Download them from Amazon</b>
          <p className="meta">Books sold without DRM can be saved as EPUB or PDF. On Amazon&apos;s website, find the book in your content library and look for a download as EPUB or PDF. Books without that choice have DRM, and digibook can&apos;t open those.</p>
        </li>
        <li>
          <b>Add the files</b>
          <p className="meta">{noStore ? 'Connect storage in Settings first.' : 'Choose as many as you like.'}</p>
          {noStore ? (
            <a className="btn line" href="/settings#storage" onClick={link}>
              Connect storage
            </a>
          ) : (
            <label className="btn line pick">
              Choose books
              <input className="sr" type="file" multiple accept={ACCEPT} disabled={!uploads.sourceId} onChange={(e) => (e.target.files?.length && uploads.add(e.target.files), (e.target.value = ''))} />
            </label>
          )}
          {uploads.items.length > 0 && (
            <div className="queue">
              {uploads.items.map((it) => (
                <QueueItem key={it.key} item={it} />
              ))}
            </div>
          )}
        </li>
        <li>
          <b>Add your highlights</b>
          <p className="meta">Connect the Kindle to a computer and choose My Clippings.txt from its documents folder. Or open the book in the Kindle app, export its notebook, and choose that HTML file.</p>
          <label className="btn pri pick">
            Choose highlights file
            <input className="sr" type="file" accept=".txt,.html,.htm,text/plain,text/html" onChange={(e) => (e.target.files?.[0] && void read(e.target.files[0]), (e.target.value = ''))} />
          </label>
          <p className="meta small">The file is read on this device and never uploaded.</p>
        </li>
      </ol>
      {error && <p className="error">{error}</p>}
    </main>
  );
}
