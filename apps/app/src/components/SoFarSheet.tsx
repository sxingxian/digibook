import { api, ApiError } from '@digibook/ui';
import { useRef, useState, useEffect, type FormEvent } from 'react';
import type { AiService } from '../App';
import { CloseIcon, SearchIcon } from '../icons';
import { fit, peopleIn } from '../lib/sofar';

type Kind = 'recap' | 'people' | 'ask';
interface Answer {
  text: string;
  whole: boolean;
}
const TABS: [Kind, string][] = [
  ['recap', 'So far'],
  ['people', 'People'],
  ['ask', 'Ask'],
];

/** What happened up to this page, who is who, and questions about it. Asks first, book by book, and never sends what comes after the page. */
export function SoFarSheet({ service, bookId, percent: now, gather, onClose }: { service: AiService; bookId: string; percent: number; gather: () => Promise<string>; onClose: () => void }) {
  const consentKey = `db-ai-ok-${bookId}`;
  const [ok, setOk] = useState(() => localStorage.getItem(consentKey) === service.tag);
  const [percent] = useState(now); // Of the page the sheet was opened on, like the text.
  const [kind, setKind] = useState<Kind>('recap');
  const [answers, setAnswers] = useState<Partial<Record<Kind, Answer>>>({});
  const [errors, setErrors] = useState<Partial<Record<Kind, string>>>({});
  const [busy, setBusy] = useState<Partial<Record<Kind, boolean>>>({});
  const [question, setQuestion] = useState('');
  const [asked, setAsked] = useState('');
  // The place where the sheet was opened: it stays the same however long an answer takes.
  const read = useRef<Promise<string>>(undefined);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => void (live.current = false);
  }, []);

  async function get(k: Kind, q = '') {
    setBusy((b) => ({ ...b, [k]: true }));
    setErrors((e) => ({ ...e, [k]: undefined }));
    setAnswers((a) => ({ ...a, [k]: undefined }));
    try {
      const all = await (read.current ??= gather());
      if (!live.current) return;
      if (all.length < 200) throw new ApiError(0, 'empty', 'There is not enough to go on yet. Read a little further.');
      const { text, whole } = fit(all, q, service.room);
      const r = await api<{ text: string }>('/ai', { method: 'POST', body: { bookId, kind: k, text, question: q || undefined, service: service.tag } });
      setAnswers((a) => ({ ...a, [k]: { text: r.text, whole } }));
    } catch (e) {
      if (!(e instanceof ApiError)) read.current = undefined;
      setErrors((x) => ({ ...x, [k]: e instanceof ApiError ? e.message : 'That did not work. Try again.' }));
    } finally {
      setBusy((b) => ({ ...b, [k]: false }));
    }
  }
  // Each part is written the first time it is looked at, so nobody spends an answer on one they don't want.
  useEffect(() => {
    if (ok && kind !== 'ask' && !answers[kind] && !busy[kind] && !errors[kind]) void get(kind);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ok, kind]);

  function ask(e: FormEvent) {
    e.preventDefault();
    const q = question.trim();
    if (q.length < 2 || busy.ask) return;
    setAsked(q);
    void get('ask', q);
  }

  const close = (
    <button className="icon" type="button" aria-label="Close" onClick={onClose}>
      <CloseIcon />
    </button>
  );
  if (!ok)
    return (
      <div className="pop low" role="dialog" aria-label="The story so far">
        <div className="sheethead">
          <h2>The story so far</h2>
          {close}
        </div>
        <p className="ask">To write this, the chapters you have read are sent to {service.own ? `${service.name}, an AI run by the people behind this digibook` : `${service.name}, an AI service`}. They leave digibook unencrypted for that moment, and we don&apos;t keep them. Chapters ahead of you are never sent.</p>
        <div className="acts">
          <button
            className="btn pri"
            type="button"
            onClick={() => {
              localStorage.setItem(consentKey, service.tag);
              setOk(true);
            }}
          >
            Allow for this book
          </button>
          <button className="btn line" type="button" onClick={onClose}>
            Not now
          </button>
        </div>
      </div>
    );

  const answer = answers[kind];
  const people = kind === 'people' && answer ? peopleIn(answer.text) : [];
  return (
    <div className="pop low" role="dialog" aria-label="The story so far">
      <div className="sheethead">
        <div className="seg" role="group" aria-label="Show">
          {TABS.map(([k, name]) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>
              {name}
            </button>
          ))}
        </div>
        {close}
      </div>
      {kind === 'ask' && (
        <form className="askbox" onSubmit={ask}>
          <label className="sr" htmlFor="question">
            Ask about what you have read
          </label>
          <input id="question" className="input" placeholder="Who sent the letter?" maxLength={300} autoComplete="off" value={question} onChange={(e) => setQuestion(e.target.value)} />
          <button className="icon" type="submit" aria-label="Ask" disabled={busy.ask || question.trim().length < 2}>
            <SearchIcon />
          </button>
        </form>
      )}
      <div className="found words" aria-live="polite">
        {kind === 'ask' && asked && <p className="asked">{asked}</p>}
        {busy[kind] ? (
          <div className="lines" role="status" aria-label="Reading what you have read">
            <span className="sk" />
            <span className="sk" />
            <span className="sk" />
            <span className="sk" />
          </div>
        ) : errors[kind] ? (
          <>
            <p>{errors[kind]}</p>
            {kind !== 'ask' && (
              <button className="btn soft" type="button" onClick={() => void get(kind)}>
                Try again
              </button>
            )}
          </>
        ) : !answer ? null : kind === 'people' ? (
          people.length ? (
            <dl className="people">
              {people.map((p, i) => (
                <div key={i}>
                  {p.name && <dt dir="auto">{p.name}</dt>}
                  <dd dir="auto">{p.who}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p>Nobody to list yet.</p>
          )
        ) : (
          <p className="said" dir="auto">
            {answer.text}
          </p>
        )}
      </div>
      <p className="meta">
        {answer && !answer.whole ? `From parts of what you have read, up to ${percent}%, as the book is long. ` : `Covers what you have read, up to ${percent}%. `}
        Written by AI ({service.name}) and can be wrong.{' '}
        <button
          className="linkish"
          type="button"
          onClick={() => {
            localStorage.removeItem(consentKey);
            onClose();
          }}
        >
          Turn off for this book
        </button>
      </p>
    </div>
  );
}
