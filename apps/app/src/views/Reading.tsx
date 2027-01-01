import { authClient } from '@digibook/ui';
import { useEffect, useMemo, useState } from 'react';
import type { Me } from '../App';
import { Progress, Ribbon } from '../components/Bits';
import { Cover } from '../components/Cover';
import { Shapes } from '../components/Waiting';
import { ForwardIcon, HeadphonesIcon, KeyIcon } from '../icons';
import { cachedBooks, finished, listBooks, statusOf, type Book } from '../lib/books';
import { inPages, isAudio } from '../lib/formats';
import { dayOf, getTime, runs, type Days } from '../lib/clock';
import { placeOf } from '../lib/place';
import { setRoom } from '../lib/room';
import { link } from '../router';

const STRIP = 8;
const started = (b: Book) => statusOf(b) === 'reading';

/** What this device read a moment ago, or offline, counts before the server has heard of it. */
function withPlace(b: Book): Book {
  const p = placeOf(b);
  if (!p) return b;
  const at = new Date(p.at).toISOString();
  return { ...b, locator: p.locator, progress: p.progress, readAt: b.readAt && b.readAt > at ? b.readAt : at };
}

/** Books in progress, last read first, then the newest ones not started, so there is always something to pick up next. */
function onTheTable(books: Book[]): Book[] {
  const newest = books.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));
  const open = newest.filter(started).sort((a, b) => (b.readAt ?? '').localeCompare(a.readAt ?? ''));
  const next = [...open, ...newest.filter((b) => !started(b) && !finished(b))];
  return (next.length ? next : newest).slice(0, STRIP);
}

const COUNT = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
export const inARow = (n: number) => (n === 1 ? 'One day' : `${COUNT[n] ?? n} days in a row`);
export const minutes = (m: number) => (m < 60 ? `${Math.max(1, Math.round(m))} min` : `${Math.floor(m / 60)} h ${Math.round(m % 60)} min`);

/** The first screen: the book you are reading, open at the line you left, in its cover's colours. */
export function Reading({ me }: { me: Me }) {
  const [books, setBooks] = useState<Book[] | null>(cachedBooks);
  const [error, setError] = useState<string | null>(null);
  const [pick, setPick] = useState<string | null>(null);

  const load = () => {
    setError(null);
    void listBooks().then(setBooks, (e: Error) => setError(e.message));
  };
  useEffect(load, [me.id]);

  const table = useMemo(() => onTheTable((books ?? []).map(withPlace)), [books]);
  const book = table.find((b) => b.id === pick) ?? table[0];
  useEffect(() => {
    if (book) void setRoom(book);
  }, [book?.id, book?.hasCover]);

  if (!books)
    return (
      <main className="scroll">
        {error ? (
          <div className="again">
            <p className="error">{error}</p>
            <button className="btn line" type="button" onClick={load}>
              Try again
            </button>
          </div>
        ) : (
          <Shapes of="reading" />
        )}
      </main>
    );
  if (!book) return <Welcome name={me.name} />;

  return (
    <main className="scroll reading">
      <Open key={book.id} book={book} />
      <section className="strip" aria-label="Your next books">
        {table.length > 1 &&
          table.map((b) => (
            <button key={b.id} type="button" aria-pressed={b.id === book.id} aria-label={b.title} onClick={() => setPick(b.id)}>
              <Cover book={b} ribbon={false} />
              <Progress value={b.progress ?? 0} label="Read" />
            </button>
          ))}
        <a className="btn big line" href="/library" onClick={link}>
          {books.length === 1 ? 'Your library' : `All ${books.length} books`}
        </a>
      </section>
      <Habit on={me.readingPrefs.clock !== false} />
      <PasskeyPrompt />
    </main>
  );
}

/** Days in a row and today's minutes, and the way to the rest. Nothing until there is something to say. */
function Habit({ on }: { on: boolean }) {
  const [days, setDays] = useState<Days['days']>([]);
  useEffect(() => void (on && getTime().then((d) => setDays(d.days), () => {})), [on]);
  const today = dayOf(new Date());
  const run = runs(days, today).now;
  const now = days.find((d) => d.day === today)?.seconds ?? 0;
  if (!on || !days.length) return null;
  const said = [run > 1 ? inARow(run) : '', now >= 60 ? `${minutes(now / 60)} today` : ''].filter(Boolean).join(', ');
  return (
    <a className="habit" href="/habits" onClick={link}>
      <Ribbon />
      {said || 'Your reading'}
      <ForwardIcon />
    </a>
  );
}

/** One book, open at your place. Without a saved line (another device, or a PDF) it shows the title large instead. */
function Open({ book }: { book: Book }) {
  const place = placeOf(book);
  const progress = book.progress ?? 0;
  const reading = progress > 0 && !finished(book);
  const page = inPages(book.format) && book.locator ? `Page ${book.locator}` : '';
  const facts = [place?.label || page || book.authors, reading ? `${Math.round(progress * 100)}% read` : ''].filter(Boolean);
  return (
    <section className="open">
      <a className="cv" href={`/read/${book.id}`} onClick={link} aria-label={`Open ${book.title}`}>
        <Cover book={book} ribbon={false} />
      </a>
      <div className="head">
        <h1 className={place?.next ? 'small' : ''}>{book.title}</h1>
        {facts.map((f) => (
          <p className="sub" key={f}>
            {f}
          </p>
        ))}
      </div>
      {place?.next && (
        <p className="passage">
          {place.was && <span className="was">{place.was}</span>} <Ribbon /> {place.next}
        </p>
      )}
      <div className="do">
        <a className="btn pri big" href={`/read/${book.id}`} onClick={link}>
          {`${reading ? 'Continue' : 'Start'} ${isAudio(book.format) ? 'listening' : 'reading'}`}
        </a>
        {!isAudio(book.format) && (
          <a className="btn big line" href={`/read/${book.id}?listen`} onClick={link} aria-label="Listen">
            <HeadphonesIcon />
            <span className="lbl">Listen</span>
          </a>
        )}
        {place?.left ? <span className="sub">{minutes(place.left)} left in book</span> : null}
      </div>
    </section>
  );
}

function Welcome({ name }: { name: string }) {
  return (
    <main className="scroll reading">
      <section className="open">
        <div className="cv blank" aria-hidden="true">
          <Ribbon />
        </div>
        <h1 className="passage">Welcome{name ? `, ${name}` : ''}. Your first book opens on this page, and stays on the line you leave.</h1>
        <div className="do">
          <a className="btn pri big" href="/upload" onClick={link}>
            Add a book
          </a>
          <span className="sub">EPUB, PDF, comics and more</span>
        </div>
      </section>
      <PasskeyPrompt />
    </main>
  );
}

const LATER = 'db-passkey-later';

/** Offers a passkey to someone who has none, until they add one or say not now. */
function PasskeyPrompt() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!navigator.onLine || localStorage.getItem(LATER)) return;
    void authClient.passkey.listUserPasskeys().then((r) => setShow(r.data?.length === 0), () => {});
  }, []);
  if (!show) return null;
  return (
    <aside className="banner">
      <KeyIcon />
      <div className="tx">
        <p>Add a passkey for faster sign-in</p>
        <span>Use Face ID, Touch ID or your device PIN instead of waiting for an email.</span>
      </div>
      <button
        className="btn line"
        type="button"
        onClick={() => {
          localStorage.setItem(LATER, '1');
          setShow(false);
        }}
      >
        Not now
      </button>
      <a className="btn pri" href="/settings#security" onClick={link}>
        Add a passkey
      </a>
    </aside>
  );
}
