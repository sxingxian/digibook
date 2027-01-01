import { ApiError, type Theme } from '@digibook/ui';
import { useCallback, useEffect, useState } from 'react';
import type { Me } from '../App';
import { BookDialog } from '../components/BookDialog';
import { Opening, type Failure, type Known } from '../components/Opening';
import { cachedBooks, openBook, type OpenedBook } from '../lib/books';
import { inPages, isAudio } from '../lib/formats';
import { setRoom } from '../lib/room';
import { go } from '../router';
import type { ReadingPrefs } from '../components/TextPanel';
import { useClock } from '../lib/clock';
import { useAwake } from '../lib/lockscreen';
import { EpubReader } from './EpubReader';
import { Listen } from './Listen';
import { PdfReader } from './PdfReader';

/** What the library already knows of this book, so its cover and title show at once. */
function known(id: string): Known | null {
  const b = cachedBooks()?.find((b) => b.id === id);
  return b ? { ...b, size: b.sizeBytes } : null;
}

/** A book to read, or one to listen to. */
export function Read(props: { id: string; me: Me; onMe: (m: Me) => void; onTheme: (t: Theme) => void }) {
  const [first] = useState(() => known(props.id));
  const [audio, setAudio] = useState(isAudio(first?.format));
  return audio ? <Listen id={props.id} me={props.me} known={first} /> : <ReadText {...props} onAudio={() => setAudio(true)} />;
}

/** Opens the book (from this device's offline copy, or a download), decrypts it here, then the reader for its format. */
function ReadText({ id, me, onMe, onTheme, onAudio }: { id: string; me: Me; onMe: (m: Me) => void; onTheme: (t: Theme) => void; onAudio: () => void }) {
  const [info, setInfo] = useState<Known | null>(() => known(id));
  const [book, setBook] = useState<OpenedBook | null>(null);
  const [fraction, setFraction] = useState(0);
  const [here, setHere] = useState(false);
  const [failed, setFailed] = useState<Failure | null>(null);
  const [attempt, setAttempt] = useState(0);
  // The first page is drawn under the opening screen, which then opens onto it.
  const [ready, setReady] = useState(false);
  const [covered, setCovered] = useState(true);
  const [details, setDetails] = useState(false);
  const [listen] = useState(() => new URLSearchParams(location.search).has('listen'));

  useClock(id, Boolean(book) && ready && me.readingPrefs.clock !== false);
  const [at] = useState(() => new URLSearchParams(location.search).get('at')?.slice(0, 2000) ?? null); // A highlight opened from the list.
  useAwake(Boolean(book) && me.readingPrefs.awake === true);

  useEffect(() => {
    if (info) void setRoom(info);
  }, [info]);

  useEffect(() => {
    const leave = new AbortController();
    const live = () => !leave.signal.aborted;
    setBook(null);
    setFailed(null);
    setFraction(0);
    openBook(id, me.id, {
      signal: leave.signal,
      onInfo: (b, local) => {
        if (!live()) return;
        setInfo((old) => ({ readAt: old?.readAt, ...b, id }));
        setHere(local);
      },
      onProgress: (f) => live() && setFraction(Math.floor(f * 500) / 500),
    }).then(
      (b) => live() && setBook(b),
      (err) => {
        if (!live()) return;
        const api = err instanceof ApiError ? err : null;
        if (api?.code === 'audio') return onAudio();
        setFailed({ message: api?.message ?? "This book couldn't be opened. Try again in a moment.", again: !api || api.status === 0 || api.status === 429 || api.status >= 500 });
      },
    );
    return () => leave.abort(); // Leaving stops the download too.
  }, [id, me.id, attempt]);

  const onReady = useCallback(() => setReady(true), []);

  return (
    <>
      {book && (
        <div className="under" inert={!ready}>
          {!inPages(book.format) ? (
            <EpubReader book={book} tools={me.tools} words={me.features?.includes('words')} clubs={me.clubs} at={at} listen={listen} onReady={onReady} onTheme={onTheme} onInfo={() => setDetails(true)} prefs={me.readingPrefs as Partial<ReadingPrefs>} onPrefs={(p) => onMe({ ...me, readingPrefs: { ...me.readingPrefs, ...p } })} />
          ) : (
            <PdfReader book={book} tools={me.tools} words={me.features?.includes('words')} clubs={me.clubs} at={at} listen={listen} onReady={onReady} onInfo={() => setDetails(true)} />
          )}
        </div>
      )}
      {covered && <Opening id={id} book={info} fraction={fraction} here={here} failed={failed} open={ready} onRetry={() => setAttempt((n) => n + 1)} onGone={() => setCovered(false)} />}
      {details && book && <BookDialog book={book} userId={me.id} family={me.features?.includes('family')} onClose={() => setDetails(false)} onSaved={(p) => setBook({ ...book, ...p })} onDeleted={() => go('/library', true)} />}
    </>
  );
}
