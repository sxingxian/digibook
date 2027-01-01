import { useEffect, useState } from 'react';
import { adminApi } from '../admin-api';
import { Ago, Head, Search, Seg } from '../parts';

interface Event {
  id: number;
  at: string;
  action: string;
  actorEmail: string | null;
  actorRole: string | null;
  targetType: string | null;
  targetId: string | null;
  ipHash: string | null;
  result: 'ok' | 'denied' | 'failed';
  metadata: Record<string, unknown>;
}

const KINDS = [
  ['', 'All'],
  ['admin', 'Admin actions'],
  ['signins', 'Sign-ins'],
  ['failures', 'Failures'],
] as const;

const LABELS: Record<string, string> = {
  'auth.sign_in': 'Signed in to the app',
  'admin.sign_in': 'Signed in to admin',
  'account.delete': 'Deleted their account',
  'billing.subscription': 'Subscription changed',
  'book.upload': 'Added a book',
  'book.delete': 'Deleted a book',
  'club.start': 'Started a book club',
  'club.end': 'Ended a book club',
  'club.note.keep': 'Kept a reported note',
  'club.note.remove': 'Deleted a reported note',
  'connection.add': 'Connected an app',
  'connection.remove': 'Disconnected an app',
  'edition.upload': 'Published a book',
  'edition.links': 'Made links for a book',
  'edition.claim': 'Claimed a book',
  'edition.delete': 'Deleted a published book',
  'edition.take_down': 'Took down a book',
  'family.invite': 'Invited a family member',
  'family.join': 'Joined a family',
  'family.remove': 'Removed a family member',
  'file.delete': 'Deleted a file',
  'invite.create': 'Sent an invite',
  'invite.revoke': 'Cancelled an invite',
  'job.daily': 'Ran the daily checks',
  'plan.push': 'Pushed prices to Stripe',
  'plan.update': 'Changed a plan',
  'pricing.copy': 'Changed the pricing page',
  'settings.signup': 'Changed sign-up settings',
  'settings.storage': 'Changed storage settings',
  'settings.voices': 'Changed voice settings',
  'settings.ai': 'Changed what AI services do',
  'ai.add': 'Added an AI service',
  'ai.change': 'Changed an AI service',
  'ai.remove': 'Removed an AI service',
  'settings.help': 'Changed translation and AI settings',
  'settings.features': 'Changed features',
  'storage.add': 'Connected storage',
  'storage.remove': 'Disconnected storage',
  'user.author': 'Made someone an author',
  'user.author_end': 'Ended someone’s author role',
  'user.suspend': 'Suspended a user',
  'user.restore': 'Restored a user',
  'user.sign_out_all': 'Signed a user out everywhere',
  'user.role': 'Changed a role',
};
const what = (e: Event) => (e.result !== 'ok' && e.action.endsWith('.sign_in') ? `Tried to sign in to ${e.action === 'admin.sign_in' ? 'admin' : 'the app'}` : (LABELS[e.action] ?? e.action));

export function Audit({ failures }: { failures: boolean }) {
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<(typeof KINDS)[number][0]>(failures ? 'failures' : '');
  const [events, setEvents] = useState<Event[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = (before: number | null) => {
    const p = new URLSearchParams({ q, kind });
    if (before) p.set('before', String(before));
    adminApi<{ events: Event[]; next: number | null }>(`/audit?${p}`).then(
      (r) => {
        setError(null);
        setEvents((old) => (before ? [...old, ...r.events] : r.events));
        setNext(r.next);
      },
      (e: Error) => setError(e.message),
    );
  };
  useEffect(() => {
    const t = setTimeout(() => load(null), q ? 250 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, kind]);

  return (
    <section aria-labelledby="h-au">
      <Head id="h-au" title="Audit log" sub="Nobody can edit or delete an entry, including staff" />
      <div className="tools">
        <Seg label="Show" options={KINDS} value={kind} onChange={setKind} />
        <Search label="Search person, action or target" value={q} onChange={setQ} />
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="panel">
        <table>
          <thead>
            <tr>
              <th>What happened</th>
              <th>Who</th>
              <th>When</th>
              <th className="wide">From</th>
              <th>Result</th>
            </tr>
          </thead>
          <tbody>
            {events.map((e) => (
              <tr key={e.id}>
                <td className="first">
                  <b>{what(e)}</b>
                  {typeof e.metadata.email === 'string' ? <small>{e.metadata.email}</small> : e.targetId && <small className="mono">{`${e.targetType ?? ''} ${e.targetId.slice(0, 8)}`}</small>}
                </td>
                <td className="m">{e.actorEmail ?? (e.action.endsWith('.sign_in') ? 'Unknown' : 'System')}</td>
                <td className="m num">
                  <Ago at={e.at} />
                </td>
                <td className="wide mono" title="Hashed IP address">
                  {e.ipHash?.slice(0, 8)}
                </td>
                <td className="side-r">
                  <span className={`st ${e.result === 'ok' ? 'ok' : 'bad'}`}>{e.result === 'ok' ? 'OK' : e.result === 'denied' ? 'Denied' : 'Failed'}</span>
                </td>
              </tr>
            ))}
            {events.length === 0 && !error && (
              <tr>
                <td colSpan={5} className="first none">
                  No events match.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="foot">
        <span>
          Showing {events.length} {events.length === 1 ? 'event' : 'events'}
        </span>
        {next && (
          <button className="btn quiet" type="button" onClick={() => load(next)}>
            Older events
          </button>
        )}
      </div>
    </section>
  );
}
