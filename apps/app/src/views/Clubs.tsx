import { ApiError, Working } from '@digibook/ui';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import type { Me } from '../App';
import { Progress } from '../components/Bits';
import { ClubThread } from '../components/ClubThread';
import { Cover } from '../components/Cover';
import { Face } from '../components/FamilyPanel';
import { LibrarySwitch } from '../components/LibrarySwitch';
import { Lines } from '../components/Waiting';
import { BackIcon, CloseIcon, LockIcon, MoreIcon, SendIcon } from '../icons';
import { cachedBooks, listBooks, type Book } from '../lib/books';
import { dropMember, endClub, getClub, joinClub, linkOf, listClubs, lookAt, newLink, pickCopy, shareNote, startClub, threads, type Club as ClubRow, type ClubPage } from '../lib/clubs';
import { bookFor } from '../lib/kindle';
import { setRoom } from '../lib/room';
import { go, link } from '../router';

const wrong = (e: unknown) => (e instanceof ApiError ? e.message : 'That did not work. Try again.');
/** The reader's own book, or the club's title in cloth. */
const coverOf = (c: { id: string; title: string; authors: string; bookId?: string | null }, books: Book[]) =>
  books.find((b) => b.id === c.bookId) ?? { id: c.id, title: c.title, authors: c.authors, format: 'epub' as const, hasCover: false, progress: null };

function useBooks() {
  const [books, setBooks] = useState<Book[]>(() => cachedBooks() ?? []);
  useEffect(() => void listBooks().then(setBooks, () => {}), []);
  return books;
}
const Copies = ({ id, books, value, none, onPick }: { id: string; books: Book[]; value: string; none: string; onPick: (id: string) => void }) => (
  <select id={id} className="input" value={value} onChange={(e) => onPick(e.target.value)}>
    <option value="">{none}</option>
    {books.toSorted((a, b) => a.title.localeCompare(b.title)).map((b) => (
      <option key={b.id} value={b.id}>
        {b.title}
      </option>
    ))}
  </select>
);
/** Members see each other's names, so someone without one is asked. */
const NameField = ({ me, value, set }: { me: Me; value: string; set: (s: string) => void }) =>
  me.name ? null : (
    <div className="field">
      <label htmlFor="cl-n">Your name in the club</label>
      <input id="cl-n" className="input" required maxLength={60} autoComplete="given-name" value={value} onChange={(e) => set(e.target.value)} />
    </div>
  );

/** Library, Clubs: the ones the reader is in, and starting one. */
export function Clubs({ me, onChanged }: { me: Me; onChanged: (m: Me) => void }) {
  const books = useBooks();
  const [clubs, setClubs] = useState<ClubRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pick, setPick] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => void listClubs().then(setClubs, (e: Error) => setError(e.message)), []);
  const start = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { id, code } = await startClub(pick, name.trim() || undefined);
      onChanged({ ...me, clubs: true, name: me.name || name.trim() });
      go(`/club/${id}#${code}`);
    } catch (err) {
      setError(wrong(err));
      setBusy(false);
    }
  };
  return (
    <main className="scroll clubs">
      <div className="headline">
        <h1>{clubs?.length ? `${clubs.length} ${clubs.length === 1 ? 'club' : 'clubs'}` : 'Clubs'}</h1>
      </div>
      <LibrarySwitch on="clubs" me={me} />
      {!clubs && !error && <Lines n={4} label="Loading your clubs" />}
      <ul className="clublist">
        {clubs?.map((c) => (
          <li key={c.id}>
            <a href={`/club/${c.id}`} onClick={link}>
              <Cover book={coverOf(c, books)} ribbon={false} />
              <span className="tx">
                <b>{c.title}</b>
                <span className="faces">
                  {c.members.slice(0, 6).map((p) => (
                    <Face key={p.id} id={p.id} name={p.name} />
                  ))}
                  <span className="sr">{c.members.map((p) => p.name).join(', ')}</span>
                </span>
              </span>
            </a>
          </li>
        ))}
      </ul>
      {error && <p className="error">{error}</p>}
      {me.features?.includes('clubs') ? (
        <form className="startclub" onSubmit={(e) => void start(e)}>
          <h2>Start a club</h2>
          <p className="meta">Up to 12 people read the same book, each with their own copy. Notes stay hidden until you reach them.</p>
          <div className="field">
            <label htmlFor="cl-b">Book</label>
            <Copies id="cl-b" books={books} value={pick} none="Pick a book" onPick={setPick} />
          </div>
          <NameField me={me} value={name} set={setName} />
          <button className="btn pri" type="submit" disabled={busy || !pick || !(me.name || name.trim())}>
            <Working on={busy} label="Starting">
              Start
            </Working>
          </button>
        </form>
      ) : (
        clubs?.length === 0 && <p className="meta">When someone sends you a link to their club, open it on this device.</p>
      )}
    </main>
  );
}

/** One club: how far everyone is, and what they wrote, up to where the reader is. */
export function ClubView({ id }: { id: string }) {
  const books = useBooks();
  const [club, setClub] = useState<ClubPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  // Just started: the link that came with it, once.
  const [code] = useState(() => (/^#[\w-]{22}$/.test(location.hash) ? location.hash.slice(1) : null));
  const [managing, setManaging] = useState(Boolean(code));
  const load = useCallback(() => getClub(id).then(setClub), [id]);
  useEffect(() => {
    if (location.hash) history.replaceState(null, '', location.pathname);
    load().catch((e) => setError(wrong(e)));
  }, [load]);
  const book = club && books.find((b) => b.id === club.bookId);
  useEffect(() => void (book && setRoom(book)), [book?.id]);
  const me = club?.members.find((p) => p.you);

  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      await load();
      setText('');
    } catch (e) {
      setError(wrong(e));
    }
    setBusy(false);
  };
  return (
    <main className="scroll club">
      <div className="clubhead">
        <a className="icon" href="/library/clubs" onClick={link} aria-label="All clubs">
          <BackIcon />
        </a>
        <h1>{club?.title ?? 'Club'}</h1>
        <button className="icon" type="button" aria-label="Members and invitations" aria-haspopup="dialog" disabled={!club} onClick={() => setManaging(true)}>
          <MoreIcon />
        </button>
      </div>
      {!club && !error && <Lines n={6} label="Opening the club" />}
      {club && (
        <>
          <ul className="pace">
            {club.members.map((p) => (
              <li key={p.id}>
                <Face id={p.id} name={p.name} />
                <span className="nm">{p.you ? 'You' : p.name}</span>
                <Progress value={p.progress} label={`${p.name} has read`} />
                <span className="pc">{Math.round(p.progress * 100)}%</span>
              </li>
            ))}
          </ul>
          {book ? (
            <a className="btn pri big" href={`/read/${book.id}`} onClick={link}>
              {me?.progress ? 'Continue reading' : 'Start reading'}
            </a>
          ) : (
            <div className="field">
              <label htmlFor="cl-c">Your copy</label>
              <Copies id="cl-c" books={books} value="" none="Pick it from your library" onPick={(b) => b && void act(() => pickCopy(id, b))} />
              <p className="meta">
                Not there yet?{' '}
                <a href="/upload" onClick={link}>
                  Add the book
                </a>
                , then come back.
              </p>
            </div>
          )}
          <form
            className="reply"
            onSubmit={(e) => {
              e.preventDefault();
              if (text.trim()) void act(() => shareNote(id, { note: text.trim(), progress: me?.progress ?? 0, label: `At ${Math.round((me?.progress ?? 0) * 100)}%` }));
            }}
          >
            <input className="input" aria-label="Write to the club" placeholder="Write to the club" maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
            <button className="icon" type="submit" aria-label="Send" disabled={busy || !text.trim()}>
              <SendIcon />
            </button>
          </form>
          {club.ahead > 0 && (
            <p className="ahead">
              <LockIcon />
              <span>
                <b>
                  {club.ahead} more {club.ahead === 1 ? 'note' : 'notes'} ahead of you
                </b>
                {club.ahead === 1 ? 'It opens' : 'They open'} as you get there.
              </span>
            </p>
          )}
          {threads(club).map((n) => (
            <ClubThread key={n.id} club={club} note={n} onChange={load} />
          ))}
        </>
      )}
      {error && <p className="error">{error}</p>}
      {managing && club && <Manage club={club} code={code} onChange={load} onClose={() => setManaging(false)} />}
    </main>
  );
}

function Manage({ club, code, onChange, onClose }: { club: ClubPage; code: string | null; onChange: () => Promise<unknown>; onClose: () => void }) {
  const [url, setUrl] = useState(code ? linkOf(code) : null);
  const [said, setSaid] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', esc);
    return () => removeEventListener('keydown', esc);
  }, [onClose]);
  const run = (work: () => Promise<unknown>) => (setError(null), work().catch((e) => setError(wrong(e))));
  const send = async () => {
    const text = `Read ${club.title} with us on digibook.`;
    if (navigator.share && matchMedia('(pointer: coarse)').matches) return void navigator.share({ text, url: url! }).catch(() => {});
    await navigator.clipboard.writeText(url!).then(() => setSaid('Copied'), () => setSaid('Select the link and copy it.'));
  };
  const you = club.members.find((p) => p.you)!;
  return (
    <div className="dialog low" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="panel" role="dialog" aria-modal="true" aria-labelledby="mc-h">
        <div className="sheethead">
          <h2 id="mc-h">{club.members.length} of 12 people</h2>
          <button className="icon" type="button" aria-label="Close" autoFocus onClick={onClose}>
            <CloseIcon />
          </button>
        </div>
        {club.organiser && (
          <div className="invite">
            {url ? (
              <>
                <input className="input" readOnly aria-label="Invitation link" value={url} onFocus={(e) => e.target.select()} />
                <button className="btn pri" type="button" onClick={() => void send()}>
                  {said === 'Copied' ? 'Copied' : 'Share'}
                </button>
              </>
            ) : (
              <button className="btn pri" type="button" onClick={() => void run(async () => setUrl(linkOf((await newLink(club.id)).code)))}>
                Make an invitation link
              </button>
            )}
          </div>
        )}
        {club.organiser && <p className="meta">Anyone with the link can join for 7 days. A new link ends the one before.</p>}
        {club.members.map((p) => (
          <div className="li" key={p.id}>
            <Face id={p.id} name={p.name} />
            <div className="tx">
              <p>{p.you ? 'You' : p.name}</p>
              {asking === p.id && <span>Their notes go too, and the link ends.</span>}
            </div>
            {club.organiser && !p.you && (
              asking === p.id ? (
                <button className="btn danger" type="button" onClick={() => void run(async () => (await dropMember(club.id, p.id), setUrl(null), setAsking(null), await onChange()))}>
                  Remove
                </button>
              ) : (
                <button className="icon" type="button" aria-label={`Remove ${p.name}`} onClick={() => setAsking(p.id)}>
                  <CloseIcon />
                </button>
              )
            )}
          </div>
        ))}
        {error && <p className="error">{error}</p>}
        <div className="book-actions">
          <button
            className={asking === 'all' ? 'btn danger' : 'btn line'}
            type="button"
            onClick={() => (asking === 'all' ? void run(async () => (await (club.organiser ? endClub(club.id) : dropMember(club.id, you.id)), go('/library/clubs', true))) : setAsking('all'))}
          >
            {club.organiser ? (asking === 'all' ? 'Yes, end it for everyone' : 'End club') : asking === 'all' ? 'Yes, leave and delete my notes' : 'Leave club'}
          </button>
        </div>
      </div>
    </div>
  );
}

const ASKED = 'db-join';
/** Someone signed out opened a link: kept through signing in, in this tab. */
export const keepJoin = () => sessionStorage.setItem(ASKED, location.hash.slice(1));
export const joinAsked = () => sessionStorage.getItem(ASKED);

/** The page an invitation link opens. */
export function Join({ me, onChanged }: { me: Me; onChanged: (m: Me) => void }) {
  const books = useBooks();
  const [code] = useState(() => location.hash.slice(1));
  const [club, setClub] = useState<Awaited<ReturnType<typeof lookAt>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    sessionStorage.removeItem(ASKED);
    lookAt(code).then((c) => (c.joined ? go(`/club/${c.id}`, true) : setClub(c)), (e) => setError(e instanceof ApiError && e.status === 400 ? 'This link is not complete. Copy all of it and try again.' : wrong(e)));
  }, [code]);
  const match = useMemo(() => (club ? (bookFor(club, books)?.id ?? '') : ''), [club, books]);
  const mine = pick ?? match;
  const join = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { id } = await joinClub(code, mine || null, name.trim() || undefined);
      onChanged({ ...me, clubs: true, name: me.name || name.trim() });
      go(`/club/${id}`, true);
    } catch (err) {
      setError(wrong(err));
      setBusy(false);
    }
  };
  return (
    <main className="scroll joinclub">
      {!club && !error && <Lines n={3} label="Opening the invitation" />}
      {club && (
        <form onSubmit={(e) => void join(e)}>
          <Cover book={coverOf({ ...club, bookId: match || null }, books)} ribbon={false} />
          <span className="faces" aria-hidden="true">
            {club.people.slice(0, 6).map((p) => (
              <Face key={p.id} id={p.id} name={p.name} />
            ))}
          </span>
          <h1>
            {club.from} invited you to read {club.title}
          </h1>
          <p className="meta">You bring your own copy. The club sees your name, how far you are, and the notes you share. Nothing else.</p>
          <div className="field">
            <label htmlFor="cl-j">Your copy</label>
            <Copies id="cl-j" books={books} value={mine} none="I'll add it later" onPick={setPick} />
          </div>
          <NameField me={me} value={name} set={setName} />
          <button className="btn pri big" type="submit" disabled={busy || !(me.name || name.trim())}>
            <Working on={busy} label="Joining">
              {mine ? 'Join with my copy' : 'Join'}
            </Working>
          </button>
        </form>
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
