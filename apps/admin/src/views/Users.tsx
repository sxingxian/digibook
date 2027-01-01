import { useCallback, useEffect, useState } from 'react';
import type { Me } from '../App';
import { adminApi } from '../admin-api';
import { ChevronIcon } from '../icons';
import { Ago, Dialog, Head, Pager, ReasonForm, Search, Seg, useToast } from '../parts';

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
  ['admins', 'Staff'],
  ['authors', 'Authors'],
  ['suspended', 'Suspended'],
] as const;

const initials = (u: User) => (u.name || u.email).split(/[\s@.]+/).slice(0, 2).map((s) => s[0]?.toUpperCase()).join('');

export function Users({ me }: { me: Me }) {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>('all');
  const [page, setPage] = useState(0);
  const [data, setData] = useState<{ users: User[]; total: number; pageSize: number } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const { toast, say, fail } = useToast();

  const load = useCallback(() => {
    const p = new URLSearchParams({ q, filter, page: String(page) });
    adminApi<{ users: User[]; total: number; pageSize: number }>(`/users?${p}`).then(setData, fail);
  }, [q, filter, page, fail]);
  useEffect(() => {
    const t = setTimeout(load, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  type Action = 'suspend' | 'restore' | 'sign-out' | 'role' | 'author';
  /** Throws when the API refuses, so the panel that asked can say why. */
  async function act(u: User, action: Action, reason?: string) {
    let body: unknown = {};
    if (action === 'suspend') body = { reason };
    if (action === 'role') body = { role: u.role === 'admin' ? 'reader' : 'admin' };
    if (action === 'author') body = { on: !u.author };
    await adminApi(`/users/${u.id}/${action}`, { method: 'POST', body });
    say(
      {
        suspend: `${u.email} is suspended and signed out.`,
        restore: `${u.email} can sign in again.`,
        'sign-out': `${u.email} is signed out everywhere.`,
        role: `${u.email} is now ${u.role === 'admin' ? 'a reader' : 'an admin'}.`,
        author: u.author ? `${u.email} can no longer publish. Their books stay up.` : `${u.email} can publish books.`,
      }[action],
    );
    setOpenId(null);
    load();
  }

  const person = data?.users.find((u) => u.id === openId);
  const canManage = (u: User) => u.id !== me.id && u.role !== 'owner' && (u.role === 'reader' || me.role === 'owner');

  return (
    <section aria-labelledby="h-us">
      <Head id="h-us" title="Users" sub={data ? `${data.total.toLocaleString()} ${data.total === 1 ? 'account' : 'accounts'}` : 'Loading…'} />
      <div className="tools">
        <Seg
          label="Show"
          options={FILTERS}
          value={filter}
          onChange={(k) => {
            setFilter(k);
            setPage(0);
          }}
        />
        <Search
          label="Search name or email"
          value={q}
          onChange={(v) => {
            setQ(v);
            setPage(0);
          }}
        />
      </div>
      <div className="panel">
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Role</th>
              <th>Plan</th>
              <th>Status</th>
              <th>Last active</th>
              <th className="wide">Joined</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data?.users.map((u) => (
              <tr key={u.id} className="go" onClick={() => setOpenId(u.id)}>
                <td className="first">
                  <div className="who">
                    <Avatar u={u} />
                    <div>
                      <button type="button" aria-haspopup="dialog">
                        {u.name || u.email}
                      </button>
                      {u.name && <small>{u.email}</small>}
                    </div>
                  </div>
                </td>
                <td className="side-r">{role(u)}</td>
                <td className="m">{plan(u)}</td>
                <td className="m">
                  <Status u={u} />
                </td>
                <td className="m">
                  <Ago at={u.lastActive} none="Never active" />
                </td>
                <td className="wide">
                  <Ago at={u.createdAt} />
                </td>
                <td className="desk">
                  <ChevronIcon />
                </td>
              </tr>
            ))}
            {data?.users.length === 0 && (
              <tr>
                <td colSpan={7} className="first none">
                  No accounts match.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {data && <Pager page={page} size={data.pageSize} total={data.total} onPage={setPage} />}
      {person && <Person key={person.id} u={person} me={me} canManage={canManage(person)} act={act} onClose={() => setOpenId(null)} />}
      {toast}
    </section>
  );
}

const role = (u: User) => (u.role === 'owner' ? 'Owner' : u.role === 'admin' ? 'Admin' : u.author ? 'Author' : 'Reader');
const plan = (u: User) => (u.plan && PLAN[u.plan]) || 'Free';
const Avatar = ({ u }: { u: User }) => (
  <span className={`av${u.role === 'owner' ? ' own' : ''}`} aria-hidden="true">
    {initials(u)}
  </span>
);
const Status = ({ u }: { u: User }) => <span className={`st ${u.banned ? 'bad' : 'ok'}`}>{u.banned ? 'Suspended' : 'Active'}</span>;

/** Everything about one account, and what staff can do with it. */
function Person({ u, me, canManage, act, onClose }: { u: User; me: Me; canManage: boolean; act: (u: User, a: 'suspend' | 'restore' | 'sign-out' | 'role' | 'author', reason?: string) => Promise<void>; onClose: () => void }) {
  const [suspending, setSuspending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (a: 'restore' | 'sign-out' | 'role' | 'author') => {
    setBusy(true);
    setError(null);
    act(u, a).catch((e: Error) => {
      setError(e.message);
      setBusy(false);
    });
  };
  const row = (title: string, text: string, label: string, onClick: () => void, danger = false) => (
    <div className="do">
      <div>
        <b>{title}</b>
        <p className="meta">{text}</p>
      </div>
      <button className={`btn${danger ? ' danger' : ''}`} type="button" disabled={busy} onClick={onClick}>
        {label}
      </button>
    </div>
  );
  return (
    <Dialog kind="sheet" label={u.name || u.email} onClose={onClose}>
      <div className="who">
        <Avatar u={u} />
        <div>
          <h3>{u.name || u.email}</h3>
          {u.name && <span className="meta">{u.email}</span>}
        </div>
      </div>
      <dl className="facts">
        {(
          [
            ['Role', role(u)],
            ['Plan', plan(u)],
            ['Status', <Status u={u} />],
            ...(u.banned && u.banReason ? [['Reason', u.banReason] as const] : []),
            ['Signs in with', u.passkeys ? `${u.passkeys} ${u.passkeys === 1 ? 'passkey' : 'passkeys'}` : 'Email code'],
            ['Last active', <Ago at={u.lastActive} />],
            ['Joined', <Ago at={u.createdAt} />],
          ] as const
        ).map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!canManage ? (
        <p className="meta do">{u.id === me.id ? 'This is you, so there is nothing to change here.' : 'Only the owner can change staff accounts.'}</p>
      ) : suspending ? (
        <div className="do form">
          <b>Suspend this account?</b>
          <p className="meta">They are signed out everywhere and cannot sign in until restored. Their books are kept.</p>
          <ReasonForm action="Suspend" onCancel={() => setSuspending(false)} onConfirm={(reason) => act(u, 'suspend', reason)} />
        </div>
      ) : (
        <>
          {!u.banned && u.role === 'reader' && row('Author', u.author ? 'Can publish books to readers.' : 'Let them publish books to readers.', u.author ? 'End author' : 'Make author', () => run('author'))}
          {me.role === 'owner' && row('Admin', u.role === 'admin' ? 'Can open this portal.' : 'Let them open this portal.', u.role === 'admin' ? 'Make reader' : 'Make admin', () => run('role'))}
          {!u.banned && row('Sign out everywhere', 'Ends every session on every device.', 'Sign out', () => run('sign-out'))}
          {u.banned ? row('Restore', 'Lets them sign in again.', 'Restore', () => run('restore')) : row('Suspend', 'Signs them out and blocks sign-in. Books are kept.', 'Suspend', () => setSuspending(true), true)}
        </>
      )}
    </Dialog>
  );
}
