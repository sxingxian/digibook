import { authClient, formatBytes } from '@digibook/ui';
import { useEffect, useMemo, useState } from 'react';
import type { Me } from '../App';
import { Cover } from '../components/Cover';
import { SearchIcon, UploadIcon } from '../icons';
import { listBooks, type Book } from '../lib/books';
import { link } from '../router';

type Filter = 'all' | 'epub' | 'pdf' | 'reading' | 'finished';
const FILTERS: [Filter, string][] = [
  ['all', 'All'],
  ['epub', 'EPUB'],
  ['pdf', 'PDF'],
  ['reading', 'In progress'],
  ['finished', 'Finished'],
];
const finished = (b: Book) => (b.progress ?? 0) >= 0.995;

export function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export function Library({ me }: { me: Me }) {
  const [books, setBooks] = useState<Book[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [view, setView] = useState<'grid' | 'list'>(() => (localStorage.getItem('db-shelf') === 'list' ? 'list' : 'grid'));
  const [hasPasskey, setHasPasskey] = useState(true);
  const welcome = new URLSearchParams(location.search).has('welcome');

  useEffect(() => {
    listBooks().then(setBooks, (e: Error) => setError(e.message));
    void authClient.passkey.listUserPasskeys().then((r) => setHasPasskey(Boolean(r.data?.length)));
  }, []);
  useEffect(() => localStorage.setItem('db-shelf', view), [view]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (books ?? []).filter(
      (b) =>
        (!needle || b.title.toLowerCase().includes(needle) || b.authors.toLowerCase().includes(needle)) &&
        (filter === 'all' ||
          (filter === 'epub' && b.format === 'epub') ||
          (filter === 'pdf' && b.format === 'pdf') ||
          (filter === 'reading' && (b.progress ?? 0) > 0 && !finished(b)) ||
          (filter === 'finished' && finished(b))),
    );
  }, [books, q, filter]);

  const current = useMemo(
    () => (books ?? []).filter((b) => b.readAt && !finished(b)).sort((a, b) => b.readAt!.localeCompare(a.readAt!))[0],
    [books],
  );

  return (
    <>
      <div className="top">
        <label className="search">
          <SearchIcon />
          <span className="sr">Search your library</span>
          <input type="search" placeholder="Search titles and authors" value={q} onChange={(e) => setQ(e.target.value)} disabled={!books?.length} />
        </label>
        <span className="sp" />
        <a className="btn pri" href="/upload" onClick={link}>
          <UploadIcon />
          Add books
        </a>
      </div>
      <div className="scroll">
        <h1>{welcome ? `Welcome${me.name ? `, ${me.name}` : ''}` : 'Library'}</h1>
        <p className="sub">{books === null ? (error ?? 'Loading…') : `${books.length} ${books.length === 1 ? 'book' : 'books'}`}</p>
        {!hasPasskey && (
          <div className="banner">
            <div className="tx">
              <p>Add a passkey for faster sign-in</p>
              <span>Next time, sign in with Face ID, Touch ID or your device PIN instead of waiting for an email.</span>
            </div>
            <a className="btn" href="/settings" onClick={link}>
              Add a passkey
            </a>
          </div>
        )}

        {current && (
          <div className="hero">
            <Cover book={current} />
            <div>
              <p className="meta">
                Continue reading{current.device ? ` · synced from ${current.device}` : ''} {ago(current.readAt!)}
              </p>
              <p className="ttl">{current.title}</p>
              {current.authors && <p className="meta">{current.authors}</p>}
              <div className="bar" role="progressbar" aria-label="Progress" aria-valuenow={Math.round((current.progress ?? 0) * 100)}>
                <i style={{ width: `${(current.progress ?? 0) * 100}%` }} />
              </div>
              <p className="meta">{Math.round((current.progress ?? 0) * 100)}%</p>
            </div>
            <a className="btn pri" href={`/read/${current.id}`} onClick={link}>
              Resume
            </a>
          </div>
        )}

        {books !== null && books.length === 0 && (
          <div className="empty">
            <UploadIcon />
            <strong>Your shelf is ready</strong>
            <p>Add EPUB and PDF books. Each one is encrypted on this device before it is stored, and opens on any device you sign in to.</p>
            <a className="btn pri" href="/upload" onClick={link}>
              Add books
            </a>
          </div>
        )}

        {!!books?.length && (
          <>
            <div className="toolbar">
              <div className="chips" role="group" aria-label="Show">
                {FILTERS.map(([f, label]) => (
                  <button key={f} type="button" className="chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>
                    {label}
                  </button>
                ))}
              </div>
              <div className="seg" role="group" aria-label="Layout">
                <button type="button" aria-pressed={view === 'grid'} onClick={() => setView('grid')}>
                  Grid
                </button>
                <button type="button" aria-pressed={view === 'list'} onClick={() => setView('list')}>
                  List
                </button>
              </div>
            </div>
            <div className={`grid${view === 'list' ? ' list' : ''}`}>
              {shown.map((b) => (
                <a key={b.id} className="book" href={`/read/${b.id}`} onClick={link}>
                  <Cover book={b} />
                  <div>
                    <div className="t">{b.title}</div>
                    {b.authors && <div className="a">{b.authors}</div>}
                    {view === 'grid' && (b.progress ?? 0) > 0 && (
                      <div className="pbar" style={{ marginTop: 6 }}>
                        <i style={{ width: `${(b.progress ?? 0) * 100}%` }} />
                      </div>
                    )}
                  </div>
                  {view === 'list' && (
                    <>
                      <span className="meta">{finished(b) ? 'Finished' : b.progress ? `${Math.round(b.progress * 100)}%` : 'Not started'}</span>
                      <span className="tag">
                        {b.format.toUpperCase()} · {formatBytes(b.sizeBytes)}
                      </span>
                    </>
                  )}
                </a>
              ))}
            </div>
            {shown.length === 0 && <p className="meta">No books match.</p>}
          </>
        )}
      </div>
    </>
  );
}
