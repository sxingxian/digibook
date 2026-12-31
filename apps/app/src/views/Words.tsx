import { ApiError } from '@digibook/ui';
import { useEffect, useMemo, useState } from 'react';
import type { Me } from '../App';
import { Progress, Ribbon } from '../components/Bits';
import { LibrarySwitch } from '../components/LibrarySwitch';
import { Hear } from '../components/SaveWord';
import { Lines } from '../components/Waiting';
import { BackIcon, DownloadIcon, SearchIcon, TrashIcon } from '../icons';
import { link } from '../router';
import { countDone, deleteWord, doneToday, dueToday, forAnki, listWords, reviewWord, split, when, type SavedWord } from '../lib/words';

function useWords() {
  const [words, setWords] = useState<SavedWord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => (setError(null), void listWords().then(setWords, (e: Error) => setError(e.message)));
  useEffect(load, []);
  const failed = error && (
    <div className="again">
      <p className="error">{error}</p>
      <button className="btn line" type="button" onClick={load}>
        Try again
      </button>
    </div>
  );
  return { words, setWords, failed };
}

function download(words: SavedWord[]) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([forAnki(words)], { type: 'text/plain' }));
  a.download = 'digibook-words.txt';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

const Sentence = ({ w }: { w: SavedWord }) => {
  const [before, word, after] = split(w.sentence, w.word);
  return (
    <p className="sentence" lang={w.language ?? undefined} dir="auto">
      {before}
      {word && <mark>{word}</mark>}
      {after}
    </p>
  );
};

/** Every saved word, the next to review first. */
export function Words({ me }: { me: Me }) {
  const { words, setWords, failed } = useWords();
  const [q, setQ] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const due = words ? dueToday(words, doneToday()).length : 0;
  const shown = useMemo(() => {
    const want = q.trim().toLocaleLowerCase();
    return words?.filter((w) => !want || [w.word, w.meaning, w.title ?? ''].some((s) => s.toLocaleLowerCase().includes(want)));
  }, [words, q]);
  const remove = (w: SavedWord) => {
    setWords((all) => all!.filter((x) => x.id !== w.id));
    setNote(null);
    deleteWord(w.id).catch(() => {
      setWords((all) => [...all!, w].sort((a, b) => a.due.localeCompare(b.due)));
      setNote(`“${w.word}” was not deleted. Try again.`);
    });
  };

  return (
    <main className="scroll wd">
      <div className="headline">
        <h1>{words?.length ? `${words.length} word${words.length === 1 ? '' : 's'}` : 'Words'}</h1>
        {Boolean(words?.length) && (
          <>
            <label className="search">
              <SearchIcon />
              <span className="sr">Search your words</span>
              <input type="search" placeholder="Search words" value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
            <button className="icon" type="button" aria-label="Download for Anki" title="Download for Anki" onClick={() => download(words!)}>
              <DownloadIcon />
            </button>
          </>
        )}
      </div>
      <LibrarySwitch on="words" me={me} />
      {failed}
      {!words && !failed && <Lines n={6} label="Loading your words" />}
      {words?.length === 0 && (
        <div className="empty">
          <h2>No words yet</h2>
          <p>Select a word in a book, look it up and save it. It comes back here for review, just before you would forget it.</p>
        </div>
      )}
      {due > 0 && !q && (
        <a className="btn pri big" href="/library/words/review" onClick={link}>
          Review {due} word{due === 1 ? '' : 's'}
        </a>
      )}
      {note && (
        <p className="error" role="alert">
          {note}
        </p>
      )}
      {shown && (
        <ul className="wordlist">
          {shown.map((w) => (
            <li key={w.id}>
              <details name="word">
                <summary>
                  <span>
                    <b lang={w.language ?? undefined}>{w.word}</b>
                    {w.meaning && <span className="meta one">{w.meaning}</span>}
                  </span>
                  <span className="meta">{when(w.due)}</span>
                </summary>
                <div className="more">
                  {w.meaning && <p>{w.meaning}</p>}
                  {w.sentence && <Sentence w={w} />}
                  <div>
                    <span className="meta">{w.title}</span>
                    <Hear word={w.word} lang={w.language} />
                    <button className="icon" type="button" aria-label={`Delete ${w.word}`} onClick={() => remove(w)}>
                      <TrashIcon />
                    </button>
                  </div>
                </div>
              </details>
            </li>
          ))}
        </ul>
      )}
      {shown?.length === 0 && q && <p className="meta">No saved word matches.</p>}
    </main>
  );
}

/** Today's words, one by one: the word in its sentence, then what it means. Forgotten ones come round again at the end. */
export function Review() {
  const { words, failed } = useWords();
  const [queue, setQueue] = useState<{ w: SavedWord; again: boolean }[] | null>(null);
  const [total, setTotal] = useState(0);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!words || queue) return;
    const today = dueToday(words, doneToday());
    setQueue(today.map((w) => ({ w, again: false })));
    setTotal(today.length);
  }, [words]);

  const now = queue?.[0];
  const answer = (knew: boolean) => {
    if (!now) return;
    // Only the first answer counts: it says how well the word was remembered.
    if (!now.again) {
      countDone();
      reviewWord(now.w.id, knew).catch((e) => setError(e instanceof ApiError ? e.message : `“${now.w.word}” was not counted. It comes back next time.`));
    }
    setQueue([...queue!.slice(1), ...(knew ? [] : [{ w: now.w, again: true }])]);
    setOpen(false);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!now || e.altKey || e.ctrlKey || e.metaKey) return;
      if (!open && (e.key === ' ' || e.key === 'Enter') && !(e.target as Element).closest('a,button')) return e.preventDefault(), setOpen(true);
      if (open && (e.key === 'ArrowLeft' || e.key === '1')) answer(false);
      if (open && (e.key === 'ArrowRight' || e.key === '2')) answer(true);
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  const at = total - (queue?.filter((x) => !x.again).length ?? 0) + 1;
  return (
    <main className="scroll review">
      <div className="revtop">
        <a className="icon" href="/library/words" onClick={link} aria-label="Back to Words">
          <BackIcon />
        </a>
        {now && (
          <>
            <Progress value={(at - 1) / total} label="Words reviewed" />
            <span className="meta">{now.again ? 'Once more' : `${at} of ${total}`}</span>
          </>
        )}
      </div>
      {failed}
      {!queue && !failed && <Lines n={3} label="Loading today's words" />}
      {now && (
        <>
          <div className="card" key={`${now.w.id}${now.again}`}>
            <div className="wd1">
              <h1 lang={now.w.language ?? undefined}>{now.w.word}</h1>
              <Hear word={now.w.word} lang={now.w.language} />
            </div>
            {now.w.sentence && <Sentence w={now.w} />}
            {open && (
              <div className="answer" role="status">
                <p>{now.w.meaning || 'Saved without a meaning.'}</p>
                {now.w.title && <span className="meta">{now.w.title}</span>}
              </div>
            )}
          </div>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="revacts">
            {open ? (
              <>
                <button className="btn line big" type="button" onClick={() => answer(false)}>
                  Forgot
                </button>
                <button className="btn pri big" type="button" onClick={() => answer(true)}>
                  Knew it
                </button>
              </>
            ) : (
              <button className="btn pri big" type="button" onClick={() => setOpen(true)}>
                Show meaning
              </button>
            )}
          </div>
        </>
      )}
      {queue && !now && (
        <div className="revdone">
          <h1 className="passage">
            {total ? 'Done' : 'Nothing to review'} <Ribbon /> for today.
          </h1>
          <a className="btn pri big" href="/" onClick={link}>
            Back to reading
          </a>
        </div>
      )}
    </main>
  );
}
