import { ApiError, formatBytes, Working } from '@digibook/ui';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Progress } from '../components/Bits';
import { Cover } from '../components/Cover';
import { Lines } from '../components/Waiting';
import { BackIcon, DownloadIcon, PlusIcon } from '../icons';
import { claim, listEditions, lookAtOffer, makeLinks, MAX_BATCH, publish, removeEdition, saveLinks, setOpen, unusedLinks, type Edition, type Offer } from '../lib/editions';
import { ACCEPT } from '../lib/formats';
import { asked, keep } from '../lib/asked';
import { go, link } from '../router';

const wrong = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'That did not work. Try again.');
const coverOf = (e: Edition) => ({ ...e, progress: null, src: `/api/published/${e.id}/cover?v=${e.sizeBytes}` });
const facts = (e: Edition) => (e.takenDown ? 'Taken down' : `${e.format.toUpperCase()}, ${formatBytes(e.sizeBytes)}, no DRM`);

/** Picks a file and puts it up, with the progress in place of the button. */
function Pick({ id, label, primary, onDone }: { id: string | null; label: string; primary?: boolean; onDone: () => Promise<unknown> }) {
  const [at, setAt] = useState<number | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const start = async (file: File) => {
    setError(null);
    setAt(null);
    try {
      await publish(file, id, setAt);
      await onDone();
    } catch (e) {
      setError(wrong(e));
    }
    setAt(undefined);
  };
  return (
    <span className="pick">
      {at === undefined ? (
        <label className={`btn ${primary ? 'pri' : 'line'}`}>
          {label}
          <input className="sr" type="file" accept={ACCEPT} onChange={(e) => (e.target.files?.[0] && void start(e.target.files[0]), (e.target.value = ''))} />
        </label>
      ) : (
        <Progress value={at} label="Uploading" />
      )}
      {error && <span className="error">{error}</span>}
    </span>
  );
}

/** Settings, Publishing: the author's books. */
export function PublishPanel() {
  const [data, setData] = useState<Awaited<ReturnType<typeof listEditions>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => listEditions().then(setData, (e) => setError(wrong(e))), []);
  useEffect(() => void load(), [load]);
  return (
    <section aria-labelledby="s-pub">
      <h2 id="s-pub">Publishing</h2>
      <p className="meta" style={{ marginTop: 0 }}>
        Put your book up once, then give each buyer a link. It works once and adds the book to their library for good. You sell wherever you like.
      </p>
      {!data && !error && <Lines n={3} label="Loading your published books" />}
      <ul className="clublist">
        {data?.books.map((e) => (
          <li key={e.id}>
            <a href={`/published/${e.id}`} onClick={link}>
              <Cover book={coverOf(e)} ribbon={false} />
              <span className="tx">
                <b>{e.title}</b>
                <span className="meta">{e.takenDown ? 'Taken down' : `${e.claimed} of ${e.made} links used`}</span>
              </span>
            </a>
          </li>
        ))}
      </ul>
      {error && <p className="error">{error}</p>}
      {data && (
        <>
          <Pick id={null} label="Add a book" primary onDone={load} />
          <p className="meta">
            Only publish a book you hold the rights to. {formatBytes(data.used)} of {formatBytes(data.max)} used.
          </p>
        </>
      )}
    </section>
  );
}

/** One published book: its links, a new version, and stopping. */
export function EditionView({ id }: { id: string }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof listEditions>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const [count, setCount] = useState('50');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const load = useCallback(() => listEditions().then(setData, (e) => setError(wrong(e))), []);
  useEffect(() => void load(), [load]);
  const e = data?.books.find((b) => b.id === id);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    setSaid(null);
    await work().catch((err) => setError(wrong(err)));
    setBusy(false);
  };
  const make = (ev: FormEvent) => {
    ev.preventDefault();
    void run(async () => {
      const codes = await makeLinks(id, Number(count));
      saveLinks(e!.title, codes);
      setMaking(false);
      setSaid(`${codes.length} ${codes.length === 1 ? 'link' : 'links'} made and downloaded`);
      await load();
    });
  };
  return (
    <main className="scroll edition">
      <a className="btn line back" href="/settings#publishing" onClick={link}>
        <BackIcon />
        Published books
      </a>
      {!data && !error && <Lines n={5} label="Loading the book" />}
      {data && !e && <p className="meta">This book is no longer here.</p>}
      {data && e && (
        <div className="edgrid">
          <Cover book={coverOf(e)} ribbon={false} />
          <div>
            <h1>{e.title}</h1>
            <p className="meta">{facts(e)}</p>
            <dl className="sums">
              <div>
                <dd>{e.made.toLocaleString('en')}</dd>
                <dt>links made</dt>
              </div>
              <div>
                <dd>{e.claimed.toLocaleString('en')}</dd>
                <dt>claimed</dt>
              </div>
              <div>
                <dd>{(e.made - e.claimed).toLocaleString('en')}</dd>
                <dt>left</dt>
              </div>
            </dl>
            {e.takenDown ? (
              <p className="meta">digibook took this book down. Readers can no longer open it, and its links do not work.</p>
            ) : (
              <>
                {making ? (
                  <form className="making" onSubmit={make}>
                    <label htmlFor="ed-n">How many links</label>
                    <span>
                      <input id="ed-n" className="input" type="number" inputMode="numeric" min={1} max={MAX_BATCH} required autoFocus value={count} onChange={(ev) => setCount(ev.target.value)} />
                      <button className="btn pri" type="submit" disabled={busy}>
                        <Working on={busy} label="Making">
                          Make and download
                        </Working>
                      </button>
                    </span>
                    <p className="meta">Up to {MAX_BATCH} at a time. Each works once, for a year.</p>
                  </form>
                ) : (
                  <div className="do">
                    <button className="btn pri big" type="button" onClick={() => setMaking(true)}>
                      <PlusIcon />
                      Make claim links
                    </button>
                    {e.made > e.claimed && (
                      <button className="btn line big" type="button" disabled={busy} onClick={() => void run(async () => saveLinks(e.title, await unusedLinks(id)))}>
                        <DownloadIcon />
                        Download unused links
                      </button>
                    )}
                  </div>
                )}
                <p className="meta" role="status">
                  {said}
                </p>
                <div className="li">
                  <div className="tx">
                    <p>Replace the file</p>
                    <span>Readers get the new version the next time they open it.</span>
                  </div>
                  <Pick id={id} label="Choose file" onDone={() => (setSaid('The new version is up'), load())} />
                </div>
                <div className="li">
                  <div className="tx">
                    <p id="ed-s">Stop new claims</p>
                    <span>Readers who already have the book keep it.</span>
                  </div>
                  <button className="sw2" type="button" role="switch" aria-checked={!e.open} aria-labelledby="ed-s" disabled={busy} onClick={() => void run(() => setOpen(id, !e.open).then(load))} />
                </div>
                <div className="li">
                  <div className="tx">
                    <p>Your storage</p>
                    <span>
                      {formatBytes(data.used)} of {formatBytes(data.max)} used
                    </span>
                  </div>
                </div>
                {!e.claimed && (
                  <div className="li">
                    <div className="tx">
                      <p>Delete this book</p>
                      <span>{asking ? 'Its links stop working, and it leaves your library.' : 'Possible until someone claims it.'}</span>
                    </div>
                    <button className={`btn ${asking ? 'danger' : 'line'}`} type="button" disabled={busy} onClick={() => (asking ? void run(() => removeEdition(id).then(() => go('/settings#publishing', true))) : setAsking(true))}>
                      {asking ? 'Yes, delete' : 'Delete'}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </main>
  );
}

/** The page a buyer's link opens. */
export function Claim() {
  // Kept in this tab until it is used: the address is cleaned at once, so the code isn't left in the history.
  const [code] = useState(() => (location.hash ? (keep('/claim'), location.hash.slice(1)) : (asked()?.split('#')[1] ?? '')));
  const [offer, setOffer] = useState<Offer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    history.replaceState(null, '', '/claim');
    lookAtOffer(code).then(setOffer, (e) => (keep(null), setError(e instanceof ApiError && e.status === 400 ? 'This link is not complete. Copy all of it and try again.' : wrong(e))));
  }, [code]);
  const take = async () => {
    setBusy(true);
    setError(null);
    try {
      const { id } = await claim(code);
      keep(null);
      go(`/read/${id}`, true);
    } catch (e) {
      setError(wrong(e));
      setBusy(false);
    }
  };
  return (
    <main className="scroll joinclub">
      {!offer && !error && <Lines n={3} label="Opening your link" />}
      {offer && (
        <div className="offer">
          <Cover book={{ ...offer, hasCover: Boolean(offer.cover), src: offer.cover ?? undefined, progress: null }} ribbon={false} />
          <h1>{offer.bookId ? 'You have this book' : 'Your book is ready'}</h1>
          <p className="meta">
            {offer.title}
            {offer.authors && (
              <>
                <br />
                by {offer.authors}
              </>
            )}
          </p>
          {offer.bookId ? (
            <>
              <a className="btn pri big" href={`/read/${offer.bookId}`} onClick={link}>
                Read
              </a>
              <p className="meta">The link was not used. You can give it to someone.</p>
            </>
          ) : (
            <>
              <button className="btn pri big" type="button" disabled={busy} onClick={() => void take()}>
                <Working on={busy} label="Adding">
                  Add to my library
                </Working>
              </button>
              <p className="meta">Yours to keep and download. No DRM.</p>
            </>
          )}
        </div>
      )}
      {error && (
        <div className="again">
          <p className="error">{error}</p>
          <a className="btn line" href="/" onClick={link}>
            Go to your books
          </a>
        </div>
      )}
    </main>
  );
}
