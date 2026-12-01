import { formatDateTime } from '@digibook/ui';
import { useEffect, useState } from 'react';
import { adminApi } from '../admin-api';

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
  'user.suspend': 'Suspended a user',
  'user.restore': 'Restored a user',
  'user.sign_out_all': 'Signed a user out everywhere',
  'user.role': 'Changed a role',
  'invite.create': 'Sent an invite',
  'invite.revoke': 'Cancelled an invite',
  'settings.signup': 'Changed sign-up settings',
};

export function Audit() {
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('');
  const [events, setEvents] = useState<Event[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = (before: number | null) => {
    const p = new URLSearchParams({ q, kind });
    if (before) p.set('before', String(before));
    adminApi<{ events: Event[]; next: number | null }>(`/audit?${p}`).then(
      (r) => {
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
      <div className="head">
        <div>
          <h1 id="h-au">Audit log</h1>
          <p className="sub">Append-only. Nobody can edit or delete an entry, including staff.</p>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="panel">
        <div className="tools">
          <label className="search">
            <span className="sr">Search audit log</span>
            <input type="search" placeholder="Search actor, action or target" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          {KINDS.map(([k, label]) => (
            <button key={k} className="chip" type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>
              {label}
            </button>
          ))}
        </div>
        <div className="tw">
          <table className="stack">
            <thead>
              <tr>
                <th>Time</th>
                <th>Actor</th>
                <th>Action</th>
                <th>Target</th>
                <th>From</th>
                <th>Result</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.id}>
                  <td className="first" style={{ whiteSpace: 'nowrap' }}>
                    {formatDateTime(e.at)}
                  </td>
                  <td data-l="Actor">{e.actorEmail ?? 'System'}</td>
                  <td data-l="Action">{LABELS[e.action] ?? e.action}</td>
                  <td data-l="Target">
                    {typeof e.metadata.email === 'string' ? e.metadata.email : e.targetType ? <span className="mono">{`${e.targetType} ${e.targetId?.slice(0, 8) ?? ''}`}</span> : ''}
                  </td>
                  <td data-l="From">
                    <span className="mono" title="Hashed IP address">
                      {e.ipHash?.slice(0, 8) ?? ''}
                    </span>
                  </td>
                  <td data-l="Result">
                    <span className={`badge ${e.result === 'ok' ? 'ok' : 'bad'}`}>{e.result === 'ok' ? 'OK' : e.result === 'denied' ? 'Denied' : 'Failed'}</span>
                  </td>
                </tr>
              ))}
              {events.length === 0 && !error && (
                <tr>
                  <td colSpan={6} className="first" style={{ color: 'var(--mute)' }}>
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
            <button className="btn" type="button" onClick={() => load(next)}>
              Older events
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
