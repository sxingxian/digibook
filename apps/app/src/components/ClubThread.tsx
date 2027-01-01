import { ApiError } from '@digibook/ui';
import { useState, type FormEvent } from 'react';
import { CloseIcon, FlagIcon, SendIcon, TrashIcon } from '../icons';
import { ago, repliesTo, report, shareNote, unshare, type ClubNote, type ClubPage } from '../lib/clubs';
import { Face } from './FamilyPanel';

/** One shared note with its answers, and a line to answer in. The same on the club's page and over a book. */
export function ClubThread({ club, note, onChange, onGone }: { club: ClubPage; note: ClubNote; onChange: () => Promise<unknown>; onGone?: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      await onChange();
      return true;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That did not work. Try again.');
      return false;
    } finally {
      setBusy(false);
    }
  };
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (text.trim() && (await run(() => shareNote(club.id, { note: text.trim(), parentId: note.id })))) setText('');
  };
  const one = (n: ClubNote) => {
    const who = club.members.find((p) => p.id === n.by);
    const mine = who?.you;
    return (
      <div className="said1" key={n.id}>
        <Face id={n.by} name={who?.name ?? '?'} />
        <div className="tx">
          <p className="who">
            <b>{mine ? 'You' : who?.name}</b>
            <span>{ago(n.createdAt)}</span>
          </p>
          {n.quote && <blockquote dir="auto">{n.quote}</blockquote>}
          {n.note && <p dir="auto">{n.note}</p>}
          {!n.parentId && n.label && <p className="meta">{n.label}</p>}
        </div>
        {(mine || club.organiser) && (
          <button className="icon sm" type="button" aria-label="Delete note" title="Delete" disabled={busy} onClick={() => void run(() => unshare(club.id, n.id)).then((ok) => ok && !n.parentId && onGone?.())}>
            <TrashIcon />
          </button>
        )}
        {!mine && !club.organiser && (
          <button className="icon sm" type="button" aria-label="Report note" title="Report" disabled={busy} onClick={() => void run(() => report(club.id, n.id)).then((ok) => ok && !n.parentId && onGone?.())}>
            <FlagIcon />
          </button>
        )}
      </div>
    );
  };
  return (
    <div className="thread">
      {one(note)}
      <div className="answers">
        {repliesTo(club, note.id).map(one)}
        <form className="reply" onSubmit={(e) => void send(e)}>
          <input className="input" aria-label="Reply" placeholder="Reply" maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
          <button className="icon" type="submit" aria-label="Send" disabled={busy || !text.trim()}>
            <SendIcon />
          </button>
        </form>
        {error && <p className="error">{error}</p>}
      </div>
    </div>
  );
}

/** Over the page, for a passage someone in the club marked. */
export function ClubSheet({ club, id, onChange, onClose }: { club: ClubPage; id: string; onChange: () => Promise<unknown>; onClose: () => void }) {
  const note = club.notes.find((n) => n.id === id);
  if (!note) return null;
  return (
    <div className="pop low" role="dialog" aria-label="Club note">
      <div className="sheethead">
        <h2>{club.title}</h2>
        <button className="icon" type="button" aria-label="Close" onClick={onClose}>
          <CloseIcon />
        </button>
      </div>
      <div className="found">
        <ClubThread club={club} note={note} onChange={onChange} onGone={onClose} />
      </div>
    </div>
  );
}
