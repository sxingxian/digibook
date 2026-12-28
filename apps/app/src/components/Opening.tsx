import { Spin } from '@digibook/ui';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BackIcon, OfflineIcon } from '../icons';
import type { Book } from '../lib/books';
import { placeOf } from '../lib/place';
import { headline, ofBytes, takeCover, timeLeft } from '../lib/wait';
import { link } from '../router';
import { Cover } from './Cover';

/** What is known of the book before it is open. */
export type Known = Pick<Book, 'id' | 'format' | 'title' | 'authors' | 'hasCover'> & Partial<Pick<Book, 'progress' | 'locator' | 'readAt'>> & { size: number };
export interface Failure {
  message: string;
  /** Trying again could help: the connection or the server failed, not the book. */
  again: boolean;
}

const still = matchMedia('(prefers-reduced-motion: reduce)');
const TURN_MS = 420;

/**
 * The book itself shows how far its download is: pale until its bytes are here, then in full colour from the bottom up.
 * It travels here from where it was tapped, and its cover opens onto the first page (`open`), which is already drawn below.
 */
export function Opening({ id, book, fraction, here, failed, open, onRetry, onGone }: {
  id: string;
  book: Known | null;
  /** 0 to 1 of the download. */
  fraction: number;
  /** Read from the copy on this device. */
  here: boolean;
  failed: Failure | null;
  open: boolean;
  onRetry: () => void;
  onGone: () => void;
}) {
  const cover = useRef<HTMLDivElement>(null);
  const began = useRef(0);
  const [now, setNow] = useState(0);
  const loading = !here && !failed && !open && fraction < 1;

  useLayoutEffect(() => {
    const from = takeCover(id);
    const el = cover.current;
    if (!from || !el || still.matches) return;
    const to = el.getBoundingClientRect();
    el.animate([{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width})` }, { transform: 'none' }], { duration: 400, easing: 'cubic-bezier(.2,.8,.2,1)' });
  }, [id]);

  // A clock for the time left, which also has to move on when no bytes arrive.
  useEffect(() => {
    if (!loading) return;
    began.current = performance.now();
    setNow(began.current);
    const t = setInterval(() => setNow(performance.now()), 1000);
    return () => clearInterval(t);
  }, [loading]);

  const gone = useRef(onGone);
  gone.current = onGone;
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => gone.current(), still.matches ? 0 : TURN_MS);
    return () => clearTimeout(t);
  }, [open]);

  const place = book && (book.progress ?? 0) > 0 ? placeOf({ id, locator: book.locator ?? null, readAt: book.readAt ?? null })?.label.replace(/^Page/, 'page') : '';
  const shown = here ? 1 : fraction;
  const left = loading ? timeLeft(now - began.current, fraction) : null;
  const [head, more] = headline(failed?.message ?? '');

  return (
    <div className="opening" data-open={open || undefined}>
      <a className="icon" href="/" onClick={link} aria-label="Back">
        <BackIcon />
      </a>
      <div className="bookup" ref={cover}>
        <div
          className="meter"
          role="progressbar"
          aria-label="Download"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(shown * 100)}
        >
          {book && (
            <>
              <div className="pale">
                <Cover book={{ ...book, progress: null }} />
              </div>
              <div className="full" style={{ clipPath: `inset(${(1 - shown) * 100}% 0 0 0)` }}>
                <Cover book={{ ...book, progress: null }} />
              </div>
              {shown > 0 && shown < 1 && <i style={{ transform: `translateY(${(1 - shown) * 100}%)` }} aria-hidden="true" />}
            </>
          )}
        </div>
      </div>
      <div className="say">
        <h1>{book?.title}</h1>
        <p className="sub">{book?.authors}</p>
        {failed ? (
          <div role="alert">
            <p className="now">{head}</p>
            {more && <p className="sub">{more}</p>}
            <div className="do">
              {failed.again && (
                <button className="btn pri big" type="button" onClick={onRetry}>
                  Try again
                </button>
              )}
              <a className="btn line big" href="/library" onClick={link}>
                Library
              </a>
            </div>
          </div>
        ) : (
          <>
            {/* Screen readers hear each step once; the numbers are on the progress bar above. */}
            <p className="now" role="status">
              {here ? (
                <>
                  <OfflineIcon />
                  Opening from this device
                </>
              ) : fraction > 0 && fraction < 1 && book ? (
                <span>
                  Downloading<span aria-hidden="true">, {ofBytes(fraction, book.size)}</span>
                </span>
              ) : (
                <>
                  <Spin />
                  {fraction >= 1 && place ? `Opening at ${place}` : 'Opening your book'}
                </>
              )}
            </p>
            {left && (
              <p className="sub">
                Slow connection, {left}.
                <br />
                Books kept on this device open without this wait.
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
