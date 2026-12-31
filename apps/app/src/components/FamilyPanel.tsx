import { ApiError, Working } from '@digibook/ui';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { Me } from '../App';
import { CloseIcon } from '../icons';
import { accept, getFamily, invite, leave, share, sharedWith, type Family, type Member } from '../lib/family';
import { hueOf } from '../lib/room';
import { link } from '../router';
import { Lines } from './Waiting';

const count = (n: number) => `${n} ${n === 1 ? 'book' : 'books'} shared`;
/** Someone's first letter, in a colour of their own. */
export const Face = ({ id, name }: { id: string; name: string }) => (
  <span className="face" style={{ '--h': hueOf(id) } as React.CSSProperties} aria-hidden="true">
    {[...name][0]?.toUpperCase()}
  </span>
);
const left = (m: Member) => {
  const days = Math.ceil((Date.parse(m.expiresAt) - Date.now()) / 86400_000);
  return days > 0 ? `Invited, ${days} ${days === 1 ? 'day' : 'days'} left` : 'The invitation ran out';
};

/** Settings, Family: who reads with you, or whose family you are in. */
export function FamilyPanel({ me, say, onChanged }: { me: Me; say: (m: string) => void; onChanged: (m: Me) => void }) {
  const [family, setFamily] = useState<Family | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const load = useCallback(() => getFamily().then(setFamily, (e: Error) => setError(e.message)), []);
  useEffect(() => void load(), [load]);

  async function run(key: string, work: () => Promise<unknown>, done?: string) {
    setBusy(key);
    setError(null);
    try {
      await work();
      const now = await getFamily();
      setFamily(now);
      setAsking(null);
      onChanged({ ...me, family: Boolean(now.member || now.members.length || now.invitations.length), invited: now.invitations.length > 0 && !now.members.length });
      if (done) say(done);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That did not work. Try again.');
    }
    setBusy(null);
  }
  const send = (e: FormEvent) => {
    e.preventDefault();
    void run('invite', async () => {
      const { sent } = await invite(email.trim());
      setEmail('');
      say(sent ? 'Invitation sent' : "The email didn't go out. They can still sign in and find the invitation in Settings.");
    });
  };
  const own = me.features?.includes('family');

  return (
    <section aria-labelledby="s-fam">
      <h2 id="s-fam">Family</h2>
      {!family && !error && <Lines n={3} label="Loading your family" />}
      {family?.invitations.map((i) => (
        <div className="li" key={i.id}>
          <Face id={i.id} name={i.organiser} />
          <div className="tx">
            <p>{i.organiser} wants to share books with you</p>
            <span>{i.email}. Your place, highlights and notes stay yours alone.</span>
          </div>
          <span className="acts tight">
            <button className="btn pri" type="button" disabled={busy !== null} onClick={() => void run(i.id, () => accept(i.id), 'You are in. Shared books are in your library.')}>
              <Working on={busy === i.id} label="Joining">
                Join
              </Working>
            </button>
            <button className="btn line" type="button" disabled={busy !== null} onClick={() => void run('no', () => leave(i.id))}>
              No thanks
            </button>
          </span>
        </div>
      ))}
      {family?.member && (
        <>
          <div className="li">
            <Face id={family.member.id} name={family.member.organiser} />
            <div className="tx">
              <p>{family.member.organiser}'s family</p>
              <span>{family.member.open ? count(family.member.books) : 'Paused, until their Plus plan is back.'}</span>
            </div>
            <button className="btn line" type="button" disabled={busy !== null} onClick={() => (asking ? void run('leave', () => leave(family.member!.id), 'You have left') : setAsking(family.member!.id))}>
              {asking ? 'Yes, leave' : 'Leave'}
            </button>
          </div>
          <p className="meta">{asking ? 'The shared books close for you. Your highlights in them come back if you are invited again.' : 'Everyone keeps their own place, highlights and notes.'}</p>
        </>
      )}
      {family && !family.member && own && (
        <>
          <p className="meta" style={{ marginTop: 0 }}>
            {family.members.length + 1} of {family.max + 1} places used. Everyone keeps their own place, highlights and notes.
          </p>
          <div className="li">
            <Face id={me.id} name={me.name || me.email} />
            <div className="tx">
              <p>You</p>
              <span>Organiser</span>
            </div>
          </div>
        </>
      )}
      {family?.members.map((m) => (
        <div className="li" key={m.id}>
          <Face id={m.id} name={m.name} />
          <div className="tx">
            <p>{m.name}</p>
            <span>{asking === m.id ? 'Books you share close for them at once.' : m.joined ? count(m.books) : left(m)}</span>
          </div>
          {asking === m.id ? (
            <span className="acts tight">
              <button className="btn danger" type="button" disabled={busy !== null} onClick={() => void run(m.id, () => leave(m.id), m.joined ? 'Removed' : 'Invitation taken back')}>
                Remove
              </button>
              <button className="btn line" type="button" onClick={() => setAsking(null)}>
                Keep
              </button>
            </span>
          ) : (
            <button className="icon" type="button" aria-label={`Remove ${m.name}`} onClick={() => setAsking(m.id)}>
              <CloseIcon />
            </button>
          )}
        </div>
      ))}
      {error && <p className="error">{error}</p>}
      {family && !family.member && own && family.members.length < family.max && (
        <form className="invite" onSubmit={send}>
          <label className="sr" htmlFor="fam-e">
            Email address
          </label>
          <input id="fam-e" className="input" type="email" required maxLength={254} placeholder="Their email address" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />
          <button className="btn pri" type="submit" disabled={busy !== null || !email.trim()}>
            <Working on={busy === 'invite'} label="Sending">
              Invite
            </Working>
          </button>
        </form>
      )}
      {family && !family.member && own && <p className="meta">For people in your household. Check that the shop you bought a book from allows sharing.</p>}
    </section>
  );
}

/** Which of the family may read one book. */
export function ShareSheet({ bookId, onClose }: { bookId: string; onClose: () => void }) {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [on, setOn] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    Promise.all([getFamily(), sharedWith(bookId)]).then(([f, ids]) => (setMembers(f.members), setOn(new Set(ids))), (e: Error) => setError(e.message));
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', esc);
    return () => removeEventListener('keydown', esc);
  }, [bookId, onClose]);
  const flip = async (id: string) => {
    const next = !on.has(id);
    const put = (yes: boolean) => setOn((s) => (yes ? new Set([...s, id]) : new Set([...s].filter((x) => x !== id))));
    put(next);
    setError(null);
    await share(bookId, id, next).catch((e: Error) => (put(!next), setError(e.message)));
  };
  return (
    <div className="dialog low" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="panel" role="dialog" aria-modal="true" aria-labelledby="sh-h">
        <div className="sheethead">
          <h2 id="sh-h">Share with family</h2>
          <button className="icon" type="button" aria-label="Close" autoFocus onClick={onClose}>
            <CloseIcon />
          </button>
        </div>
        {!members && !error && <Lines n={2} label="Loading your family" />}
        {members?.map((m) => (
          <div className="li" key={m.id}>
            <Face id={m.id} name={m.name} />
            <div className="tx">
              <p>{m.name}</p>
              <span>{!m.joined ? 'Starts when they join' : on.has(m.id) ? 'Can read this book' : 'Not shared'}</span>
            </div>
            <button className="sw2" type="button" role="switch" aria-checked={on.has(m.id)} aria-label={`Share with ${m.name}`} onClick={() => void flip(m.id)} />
          </div>
        ))}
        {members?.length === 0 ? (
          <>
            <p className="meta">Nobody is in your family yet.</p>
            <a className="btn pri" href="/settings#family" onClick={link}>
              Invite someone
            </a>
          </>
        ) : (
          members && <p className="meta">Copies they kept on a device go the next time their app connects.</p>
        )}
        {error && <p className="error">{error}</p>}
      </div>
    </div>
  );
}
