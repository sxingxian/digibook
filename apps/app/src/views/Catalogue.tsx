import { ApiError, formatBytes, Spin } from '@digibook/ui';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Progress } from '../components/Bits';
import { Lines } from '../components/Waiting';
import { BackIcon, CheckIcon, ForwardIcon, PlusIcon, SearchIcon } from '../icons';
import { cachedBooks, listBooks, listSources, uploadBook } from '../lib/books';
import { cataloguePage, catalogueUrl } from '../lib/connections';
import { inspectBook, MAX_BOOK_BYTES } from '../lib/inspect';
import { parsePage, searchUrl, type Entry, type Page } from '../lib/opds';
import { go, link } from '../router';

const plain = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const idOf = (b: { title: string }) => plain(b.title);
type State = { at: number } | { error: string } | { done: string };

/** A catalogue's shelves and books. Adding one brings the file here, checks it, and encrypts it like any other. */
export function Catalogue({ id }: { id: string }) {
  const [name, setName] = useState('');
  // The way back up: the addresses of the shelves above this one.
  const [trail, setTrail] = useState<string[]>(['']);
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [again, setAgain] = useState(0);
  const [q, setQ] = useState('');
  const [state, setState] = useState<Record<string, State>>({});
  const [have, setHave] = useState(() => new Map((cachedBooks() ?? []).map((b) => [idOf(b), b.id])));
  const search = useRef<Page['search']>(null);
  const href = trail.at(-1)!;

  useEffect(() => void listBooks().then((b) => setHave(new Map(b.map((x) => [idOf(x), x.id]))), () => {}), []);
  const load = async (to: string) => {
    const r = await cataloguePage(id, to);
    setName(r.name);
    const p = parsePage(r.body, r.url);
    search.current ??= p.search;
    return p;
  };
  useEffect(() => {
    let live = true;
    setPage(null);
    setError(null);
    setState({});
    load(href).then((p) => live && setPage(p), (e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [id, href, again]);

  async function onMore() {
    if (!page?.next || more) return;
    setMore(true);
    await load(page.next).then(
      (p) => setPage({ ...page, folders: [...page.folders, ...p.folders], books: [...page.books, ...p.books.map((b) => ({ ...b, key: `${page.books.length}/${b.key}` }))], next: p.next }),
      (e: Error) => setError(e.message),
    );
    setMore(false);
  }

  async function onSearch(e: FormEvent) {
    e.preventDefault();
    if (!q.trim() || !search.current) return;
    try {
      const to = await searchUrl(search.current, q.trim(), (h) => cataloguePage(id, h));
      setTrail([...trail, to]);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function add(b: Entry) {
    const put = (s: State) => setState((x) => ({ ...x, [b.key]: s }));
    put({ at: 0 });
    try {
      const { sources } = await listSources();
      const usable = sources.filter((s) => s.usable);
      const to = usable.find((s) => s.id === localStorage.getItem('db-source')) ?? usable[0];
      if (!to) throw new ApiError(400, 'no_storage', 'Connect storage in Settings first.');
      const file = await download(catalogueUrl(id, 'file', b.file!.href), `${b.title}.${b.file!.format}`, b.file!.size, (f) => put({ at: f / 2 }));
      const found = await inspectBook(file);
      if (!found.ok) throw new ApiError(400, 'refused', found.reason);
      const made = await uploadBook(found.file ?? file, { ...found, title: found.title || b.title, authors: found.authors || b.authors }, to.id, (f) => put({ at: 0.5 + f / 2 }));
      put({ done: made });
      setHave((x) => new Map(x).set(idOf(b), made)); // Still known on another shelf.
    } catch (err) {
      put({ error: err instanceof ApiError ? err.message : 'Not added. Check your connection and try again.' });
    }
  }

  const up = () => (trail.length > 1 ? setTrail(trail.slice(0, -1)) : go('/upload'));
  return (
    <main className="scroll cat">
      <button type="button" className="icon backline" onClick={up} aria-label="Back">
        <BackIcon />
      </button>
      <div className="headline">
        <h1>{(trail.length > 1 && page?.title) || name || 'Catalogue'}</h1>
        {search.current && (
          <form className="search" role="search" onSubmit={onSearch}>
            <SearchIcon />
            <label className="sr" htmlFor="cat-q">
              Search {name}
            </label>
            <input id="cat-q" type="search" enterKeyHint="search" placeholder={`Search ${name}`} value={q} onChange={(e) => setQ(e.target.value)} />
          </form>
        )}
      </div>
      {error && (
        <div className="again">
          <p className="error">{error}</p>
          <button className="btn line" type="button" onClick={() => setAgain(again + 1)}>
            Try again
          </button>
        </div>
      )}
      {!page && !error && <Lines n={6} label="Opening the catalogue" />}
      {page && !page.folders.length && !page.books.length && <p className="meta">Nothing here.</p>}
      {page && (
        <ul className="catlist">
          {page.folders.map((f) => (
            <li key={f.href + f.title}>
              <button type="button" className="shelf" onClick={() => setTrail([...trail, f.href])}>
                <span className="tx">
                  <b>{f.title}</b>
                  {f.note && <span>{f.note}</span>}
                </span>
                <ForwardIcon />
              </button>
            </li>
          ))}
          {page.books.map((b) => {
            const s = state[b.key];
            const mine = s && 'done' in s ? s.done : have.get(idOf(b));
            const busy = s && 'at' in s ? s.at : null;
            const tooBig = (b.file?.size ?? 0) > MAX_BOOK_BYTES;
            return (
              <li key={b.key}>
                {b.cover ? <img src={catalogueUrl(id, 'cover', b.cover)} alt="" loading="lazy" onError={(e) => (e.currentTarget.style.visibility = 'hidden')} /> : <span className="nocover" />}
                <span className="tx">
                  <b>{b.title}</b>
                  {b.authors && <span>{b.authors}</span>}
                  <span className={s && 'error' in s ? 'error' : undefined}>
                    {s && 'error' in s ? s.error : mine ? 'In your library' : !b.file ? 'No file digibook can read' : tooBig ? 'Too large for digibook' : `${b.file.format.toUpperCase()}${b.file.size ? `, ${formatBytes(b.file.size)}` : ''}`}
                  </span>
                  {busy !== null && <Progress value={busy} label={`Adding ${b.title}`} />}
                </span>
                {mine ? (
                  <a className="icon" href={`/read/${mine}`} onClick={link} aria-label={`Read ${b.title}`} title="Read">
                    <CheckIcon />
                  </a>
                ) : busy !== null ? (
                  <Spin />
                ) : (
                  b.file && !tooBig && (
                    <button type="button" className="icon ring" aria-label={`Add ${b.title}`} title="Add" onClick={() => void add(b)}>
                      <PlusIcon />
                    </button>
                  )
                )}
              </li>
            );
          })}
        </ul>
      )}
      {page?.next && (
        <button type="button" className="btn line" disabled={more} onClick={() => void onMore()}>
          {more ? 'Loading' : 'Show more'}
        </button>
      )}
    </main>
  );
}

async function download(url: string, name: string, expected: number | null, onProgress: (f: number) => void): Promise<File> {
  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok || !res.body) {
    const e = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    throw new ApiError(res.status, e.error ?? 'error', e.message ?? 'The catalogue did not send the book.');
  }
  const size = Number(res.headers.get('Content-Length')) || expected || 0;
  const parts: BlobPart[] = [];
  let got = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    if (got > MAX_BOOK_BYTES) {
      void reader.cancel();
      throw new ApiError(400, 'too_large', 'This book is too large for digibook.');
    }
    if (size) onProgress(Math.min(1, got / size));
  }
  return new File(parts, name.replace(/[\\/:*?"<>|]/g, ' '));
}
