import { useEffect, useState } from 'react';
import { BackIcon } from '../icons';
import { cachedBooks, finished, nextInSeries, updateBook, type Book, type OpenedBook } from '../lib/books';
import type { Note } from '../lib/library';
import { bookTime } from '../lib/clock';
import { minutes } from '../views/Reading';
import { link } from '../router';
import { Cover } from './Cover';

/** Past the last page: the book is finished, and the next one in its series is there to start. */
export function TheEnd({ book, notes, onBack }: { book: OpenedBook; notes: Note[]; onBack: () => void }) {
  const [next] = useState<Book | null>(() => nextInSeries(book, cachedBooks() ?? []));
  useEffect(() => {
    if (!finished(book)) void updateBook(book.id, { readingStatus: 'finished' }).catch(() => {});
    const esc = (e: KeyboardEvent) => (e.key === 'Escape' || e.key === 'ArrowLeft') && (e.stopPropagation(), onBack());
    addEventListener('keydown', esc, true);
    return () => removeEventListener('keydown', esc, true);
  }, [book, onBack]);
  const [time, setTime] = useState<{ seconds: number; days: number } | null>(null);
  useEffect(() => void bookTime(book.id).then(setTime, () => {}), [book.id]);
  const marks = notes.filter((n) => n.kind === 'highlight').length;
  const facts = [
    time && time.seconds >= 60 ? `${minutes(time.seconds / 60)}${time.days > 1 ? ` over ${time.days} days` : ''}` : '',
    marks ? (marks === 1 ? '1 highlight' : `${marks} highlights`) : '',
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <section className="theend" aria-labelledby="te-h">
      <button className="icon" type="button" aria-label="Back to the last page" autoFocus onClick={onBack}>
        <BackIcon />
      </button>
      <p className="sub">You finished</p>
      <h1 id="te-h">{book.title}</h1>
      {facts && <p className="sub">{facts}</p>}
      {next ? (
        <div className="nextup">
          <p className="sub">Next in {next.series}</p>
          <div className="nb">
            <Cover book={next} ribbon={false} />
            <div>
              <b>{next.title}</b>
              <p className="sub">{next.authors}</p>
            </div>
          </div>
          <a className="btn pri big" href={`/read/${next.id}`} onClick={link}>
            {next.progress ? 'Continue reading' : 'Start reading'}
          </a>
        </div>
      ) : (
        <a className="btn pri big" href="/library" onClick={link}>
          Choose the next one
        </a>
      )}
    </section>
  );
}
