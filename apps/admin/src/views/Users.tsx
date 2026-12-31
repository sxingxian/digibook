import { formatDateTime } from '@digibook/ui';
import { useCallback, useEffect, useState } from 'react';
import type { Me } from '../App';
import { adminApi } from '../admin-api';

interface User {
  id: string;
  email: string;
  name: string;
  role: 'reader' | 'admin' | 'owner';
  author: boolean;
  banned: boolean;
  banReason: string | null;
  createdAt: string;
  lastActive: string | null;
  passkeys: number;
  plan: string | null;
}

const PLAN: Record<string, string> = { active: 'Plus', trialing: 'Plus trial', past_due: 'Plus, payment due', canceled: 'Ended', unpaid: 'Unpaid', incomplete: 'Checkout started', incomplete_expired: 'Checkout expired', paused: 'Paused' };

const FILTERS = [
  ['all', 'All'],
  ['admins', 'Admins'],
  ['authors', 'Authors'],
  ['suspended', 'Suspended'],
] as const;

const initials = (u: User) => (u.name || u.email).split(/[\s@.]+/).slice(0, 2).map((s) => s[0]?.toUpperCase()).join('');

export function Users({ me }: { me: Me }) {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>('all');
  const [page, setPage] = useState(0);
  const [data, setData] = useState<{ users: User[]; total: number; pageSize: number } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(() => {
    const p = new URLSearchParams({ q, filter, page: String(page) });
    adminApi<{ users: User[]; total: number; pageSize: number }>(`/users?${p}`).then(setData, (e: Error) => setMsg(e.message));
  }, [q, filter, page]);
  useEffect(() => {
    const t = setTimeout(load, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  const [suspending, setSuspending] = useState<User | null>(null);
  const [reason, setReason] = useState('');

  async function act(u: User, action: 'suspend' | 'restore' | 'sign-out' | 'role' | 'author') {
    let body: unknown;
    if (action === 'suspend') body = { reason: reason.trim() };
    if (action === 'role') body = { role: u.role === 'admin' ? 'reader' : 'admin' };
    if (action === 'author') body = { on: !u.author };
    try {
      await adminApi(`/users/${u.id}/${action}`, { method: 'POST', body: body ?? {} });
      setMsg(
        { suspend: `${u.email} is suspended and signed out.`, restore: `${u.email} can sign in again.`, 'sign-out': `${u.email} is signed out everywhere.`, role: `${u.email} is now ${u.role === 'admin' ? 'a reader' : 'an admin'}.`, author: u.author ? `${u.email} can no longer publish. Their books stay up.` : `${u.email} can publish books.` }[action],
      );
      setSuspending(null);
      setReason('');
      load();
    } catch (e) {
      setMsg((e as Error).message);
    }
  }

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const canManage = (u: User) => u.id !== me.id && u.role !== 'owner' && (u.role === 'reader' || me.role === 'owner');

  return (
    <section aria-labelledby="h-us">
      <div className="head">
        <div>
          <h1 id="h-us">Users</h1>
          <p className="sub">{data ? `${data.total.toLocaleString()} ${data.total === 1 ? 'account' : 'accounts'}` : 'Loading…'}</p>
        </div>
      </div>
      {msg && (
        <p className="meta" role="status" style={{ marginBottom: 12 }}>
          {msg}
        </p>
      )}
      <div className="panel">
        <div className="tools">
          <label className="search">
            <span className="sr">Search users</span>
            <input
              type="search"
              placeholder="Search name or email"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(0);
              }}
            />
          </label>
          {FILTERS.map(([k, label]) => (
            <button
              key={k}
              className="chip"
              type="button"
              aria-pressed={filter === k}
              onClick={() => {
                setFilter(k);
                setPage(0);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="tw">
          <table className="stack">
            <thead>
              <tr>
                <th>User</th>
                <th>Role</th>
                <th>Status</th>
                <th>Plan</th>
                <th>Sign-in</th>
                <th>Joined</th>
                <th>Last active</th>
                <th>
                  <span className="sr">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data?.users.map((u) => (
                <tr key={u.id}>
                  <td className="first">
                    <div className="who">
                      <span className="i" aria-hidden="true">
                        {initials(u)}
                      </span>
                      <div>
                        {u.name || u.email}
                        {u.name && <small>{u.email}</small>}
                      </div>
                    </div>
                  </td>
                  <td data-l="Role">{u.role === 'reader' ? (u.author ? 'Author' : 'Reader') : <span className="badge role">{u.role === 'owner' ? 'Owner' : 'Admin'}</span>}</td>
                  <td data-l="Status">
                    {u.banned ? (
                      <span className="badge bad" title={u.banReason ?? undefined}>
                        <span className="dot bad" />
                        Suspended
                      </span>
                    ) : (
                      <span className="badge ok">
                        <span className="dot ok" />
                        Active
                      </span>
                    )}
                  </td>
                  <td data-l="Plan">{u.plan && PLAN[u.plan] ? PLAN[u.plan] : 'Free'}</td>
                  <td data-l="Sign-in">{u.passkeys ? `Passkey (${u.passkeys})` : 'Email link'}</td>
                  <td data-l="Joined">{formatDateTime(u.createdAt)}</td>
                  <td data-l="Last active">{u.lastActive ? formatDateTime(u.lastActive) : 'Never'}</td>
                  <td>
                    {canManage(u) && (
                      <div className="rowact">
                        {u.banned ? (
                          <button className="btn" type="button" onClick={() => act(u, 'restore')}>
                            Restore
                          </button>
                        ) : (
                          <>
                            <button className="btn" type="button" onClick={() => act(u, 'sign-out')}>
                              Sign out
                            </button>
                            {u.role === 'reader' && (
                              <button className="btn" type="button" onClick={() => act(u, 'author')}>
                                {u.author ? 'End author' : 'Make author'}
                              </button>
                            )}
                            <button className="btn danger" type="button" onClick={() => setSuspending(u)}>
                              Suspend
                            </button>
                          </>
                        )}
                        {me.role === 'owner' && (
                          <button className="btn" type="button" onClick={() => act(u, 'role')}>
                            {u.role === 'admin' ? 'Make reader' : 'Make admin'}
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {data && data.users.length === 0 && (
                <tr>
                  <td colSpan={8} className="first" style={{ color: 'var(--mute)' }}>
                    No accounts match.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="foot">
          <span>
            Page {page + 1} of {pages}
          </span>
          <span style={{ display: 'flex', gap: 8 }}>
            <button className="btn" type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>
              Previous
            </button>
            <button className="btn" type="button" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>
              Next
            </button>
          </span>
        </div>
      </div>
      {suspending && (
        <div className="scrim" role="presentation">
          <form
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="sus-t"
            onSubmit={(e) => {
              e.preventDefault();
              void act(suspending, 'suspend');
            }}
          >
            <h3 id="sus-t">Suspend {suspending.name || suspending.email}?</h3>
            <p>They are signed out everywhere and cannot sign in until restored. Their books are kept.</p>
            <div className="field" style={{ padding: 0 }}>
              <label htmlFor="reason">Reason, saved in the audit log</label>
              <input id="reason" className="input" autoFocus minLength={3} maxLength={300} required value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
            <div className="acts">
              <button className="btn" type="button" onClick={() => setSuspending(null)}>
                Cancel
              </button>
              <button className="btn pri" type="submit" disabled={reason.trim().length < 3}>
                Suspend
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
