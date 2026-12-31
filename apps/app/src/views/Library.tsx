import { formatBytes } from '@digibook/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Me } from '../App';
import { Progress } from '../components/Bits';
import { BookDialog } from '../components/BookDialog';
import { Cover } from '../components/Cover';
import { CollectionsDialog } from '../components/CollectionsDialog';
import { Shapes } from '../components/Waiting';
import { CheckIcon, CloseIcon, MoreIcon, OfflineIcon, SearchIcon, SortIcon } from '../icons';
import { cachedBooks, finished, listBooks, type Book } from '../lib/books';
import { listCollections, type Collection } from '../lib/library';
import { listOffline } from '../lib/offline';
import { SORTS, sortBooks, type Sort } from '../lib/sort';
import { link, useHash } from '../router';

type Filter = 'all' | 'epub' | 'pdf' | 'reading' | 'finished';
const FILTERS: [Filter, string][] = [
  ['all', 'All'],
  ['reading', 'In progress'],
  ['finished', 'Finished'],
  ['epub', 'EPUB'],
  ['pdf', 'PDF'],
];
const state = (b: Book) => (finished(b) ? 'Finished' : b.progress ? `${Math.round(b.progress * 100)}% read` : 'Not started');

export function Library({ me }: { me: Me }) {
  const [books, setBooks] = useState<Book[] | null>(cachedBooks);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [collections, setCollections] = useState<Collection[]>([]);
  const [col, setCol] = useState<string | null>(null);
  const [editCols, setEditCols] = useState(false);
  const [details, setDetails] = useState<Book | null>(null);
  const [offline, setOffline] = useState<Map<string, number>>(new Map());
  const [view, setView] = useState<'grid' | 'list'>(() => (localStorage.getItem('db-shelf') === 'list' ? 'list' : 'grid'));
  const [sort, setSort] = useState<Sort>(() => { const s = localStorage.getItem('db-sort'); return s && s in SORTS ? (s as Sort) : 'read'; });
  const [sorting, setSorting] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const hash = useHash();

  const reload = useCallback(() => {
    setError(null);
    listBooks().then(setBooks, (e: Error) => setError(e.message));
    void listCollections().then(setCollections, () => {});
    void listOffline(me.id).then(setOffline, () => {});
  }, [me.id]);
  useEffect(reload, [reload]);
  useEffect(() => localStorage.setItem('db-shelf', view), [view]);
  useEffect(() => localStorage.setItem('db-sort', sort), [sort]);
  const any = Boolean(books?.length);
  useEffect(() => {
    if (hash === 'search') search.current?.focus();
  }, [hash, any]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const inCol = col ? new Set(collections.find((c) => c.id === col)?.bookIds ?? []) : null;
    const some = (books ?? []).filter(
      (b) =>
        (!inCol || inCol.has(b.id)) &&
        (!needle || b.title.toLowerCase().includes(needle) || b.authors.toLowerCase().includes(needle)) &&
        (filter === 'all' ||
          (filter === 'epub' && b.format === 'epub') ||
          (filter === 'pdf' && b.format === 'pdf') ||
          (filter === 'reading' && (b.progress ?? 0) > 0 && !finished(b)) ||
          (filter === 'finished' && finished(b))),
    );
    return sortBooks(some, sort);
  }, [books, q, filter, col, collections, sort]);

  const closeDetails = useCallback(() => {
    setDetails(null);
    reload(); // Collections or the offline copy may have changed in there.
  }, [reload]);

  return (
    <main className="scroll">
      <div className="headline">
        <h1>{books === null ? 'Library' : `${books.length} ${books.length === 1 ? 'book' : 'books'}`}</h1>
        {any && (
          <label className="search">
            <SearchIcon />
            <span className="sr">Search your library</span>
            <input ref={search} type="search" placeholder="Search titles and authors" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
        )}
        {any && (
          <button className="icon" type="button" aria-label={`Sort: ${SORTS[sort]}`} aria-haspopup="dialog" onClick={() => setSorting(true)}>
            <SortIcon />
          </button>
        )}
      </div>
      {books === null &&
        (error ? (
          <div className="again">
            <p className="error">{error}</p>
            <button className="btn line" type="button" onClick={reload}>
              Try again
            </button>
          </div>
        ) : (
          <Shapes of="library" />
        ))}

      {books?.length === 0 && (
        <div className="empty">
          <h2>Your shelf is ready</h2>
          <p>Add EPUB and PDF books. Each one is encrypted on this device before it is stored, and opens on any device you sign in to.</p>
          <a className="btn pri big" href="/upload" onClick={link}>
            Add books
          </a>
        </div>
      )}

      {any && (
        <>
          <div className="toolbar">
            <div className="chips" role="group" aria-label="Show">
              {FILTERS.map(([f, label]) => (
                <button key={f} type="button" className="chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>
                  {label}
                </button>
              ))}
              {collections.length > 0 && <span className="chipsep" aria-hidden="true" />}
              {collections.map((c) => (
                <button key={c.id} type="button" className="chip" aria-pressed={col === c.id} onClick={() => setCol(col === c.id ? null : c.id)}>
                  {c.name} <span className="cnt">{c.bookIds.length}</span>
                </button>
              ))}
              <button type="button" className="chip ghost" onClick={() => setEditCols(true)}>
                {collections.length ? 'Edit collections' : 'New collection'}
              </button>
            </div>
            <div className="seg" role="group" aria-label="Layout">
              <button type="button" aria-pressed={view === 'grid'} onClick={() => setView('grid')}>
                Covers
              </button>
              <button type="button" aria-pressed={view === 'list'} onClick={() => setView('list')}>
                List
              </button>
            </div>
          </div>
          <ul className={`grid${view === 'list' ? ' list' : ''}`}>
            {shown.map((b) => (
              <li key={b.id} className="book">
                <a href={`/read/${b.id}`} onClick={link}>
                  <span className="cw">
                    <Cover book={b} />
                    {offline.has(b.id) && (
                      <span className="onbadge" title="Kept on this device">
                        <OfflineIcon />
                        <span className="sr">Kept on this device</span>
                      </span>
                    )}
                  </span>
                  <span className="tx">
                    <span className="t">{b.title}</span>
                    <span className="a">{view === 'grid' && (b.progress ?? 0) > 0 ? state(b) : b.authors}</span>
                  </span>
                  {view === 'list' && (
                    <>
                      <span className="a stat">
                        {state(b)}
                        {(b.progress ?? 0) > 0 && !finished(b) && <Progress value={b.progress ?? 0} label="Read" />}
                      </span>
                      <span className="a size">
                        {b.format.toUpperCase()}, {formatBytes(b.sizeBytes)}
                      </span>
                    </>
                  )}
                </a>
                <button type="button" className="icon more" aria-label={`Details of ${b.title}`} onClick={() => setDetails(b)}>
                  <MoreIcon />
                </button>
              </li>
            ))}
          </ul>
          {shown.length === 0 && <p className="meta">{col ? "No books in this collection yet. Add them from a book's details." : 'No books match.'}</p>}
        </>
      )}
      {sorting && <SortSheet value={sort} onPick={(s) => (setSort(s), setSorting(false))} onClose={() => setSorting(false)} />}
      {editCols && (
        <CollectionsDialog
          collections={collections}
          onChange={(next) => {
            setCollections(next);
            if (col && !next.some((c) => c.id === col)) setCol(null);
          }}
          onClose={() => setEditCols(false)}
        />
      )}
      {details && <BookDialog book={{ ...details, size: details.sizeBytes }} userId={me.id} onClose={closeDetails} onSaved={() => {}} onDeleted={closeDetails} />}
    </main>
  );
}

function SortSheet({ value, onPick, onClose }: { value: Sort; onPick: (s: Sort) => void; onClose: () => void }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', esc);
    return () => removeEventListener('keydown', esc);
  }, [onClose]);
  return (
    <div className="dialog low" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="panel" role="dialog" aria-modal="true" aria-labelledby="so-h">
        <div className="sheethead">
          <h2 id="so-h">Sort by</h2>
          <button className="icon" type="button" aria-label="Close" onClick={onClose}>
            <CloseIcon />
          </button>
        </div>
        <div className="picks">
          {(Object.keys(SORTS) as Sort[]).map((s) => (
            <button key={s} type="button" aria-pressed={value === s} autoFocus={value === s} onClick={() => onPick(s)}>
              {SORTS[s]}
              {value === s && <CheckIcon />}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
