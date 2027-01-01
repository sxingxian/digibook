import { formatBytes } from '@digibook/ui';
import { useEffect, useState } from 'react';
import { adminApi } from '../admin-api';
import { ChevronIcon } from '../icons';
import { Head } from '../parts';
import { link, to } from '../router';
import { needsPush, type Plan } from './Plans';

interface Data {
  plus: number;
  failingSources: number;
  counts: { total: number; staff: number; suspended: number; new14: number; active30: number; denied24h: number };
  signupsPerDay: { day: string; n: number }[];
  signupMode: 'open' | 'invite' | 'closed';
  storage: { mode: 'off' | 'staff' | 'plus' | 'everyone'; books: number; hostedBytes: number; ownBytes: number };
}

const MODE = { open: 'Open', invite: 'Invite only', closed: 'Closed' } as const;
const POOL = 10e9;

/** The last 14 days in Singapore time, oldest first, as YYYY-MM-DD. */
function last14(): string[] {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Singapore' });
  return Array.from({ length: 14 }, (_, i) => fmt.format(new Date(Date.now() - (13 - i) * 86400_000)));
}

export function Overview({ reports }: { reports: number }) {
  const [data, setData] = useState<Data | null>(null);
  const [unpushed, setUnpushed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    adminApi<Data>('/overview').then(setData, (e: Error) => setError(e.message));
    // Only a hint on this page, so a failure here is not worth an error.
    adminApi<{ plans: Plan[] }>('/plans').then((r) => setUnpushed(r.plans.filter(needsPush).length), () => {});
  }, []);

  if (!data)
    return (
      <section aria-labelledby="h-ov">
        <Head id="h-ov" title="Overview" sub={error ? undefined : 'Loading…'} />
        {error && <p className="error">{error}</p>}
      </section>
    );
  const days = last14();
  const byDay = new Map(data.signupsPerDay.map((d) => [d.day, d.n]));
  const max = Math.max(1, ...days.map((d) => byDay.get(d) ?? 0));
  const c = data.counts;
  const s = data.storage;
  const used = Math.min(100, (s.hostedBytes / POOL) * 100);

  const todo = [
    s.hostedBytes > 0.8 * POOL && { bad: true, title: 'Hosted storage is nearly full', text: `${formatBytes(s.hostedBytes)} of the 10 GB pool`, href: '/files' },
    data.failingSources > 0 && { bad: true, title: `${data.failingSources} storage ${data.failingSources === 1 ? 'connection is' : 'connections are'} failing`, text: 'Readers may not be able to open books kept there', href: '/files/storage' },
    reports > 0 && { bad: false, title: `${reports} reported ${reports === 1 ? 'note' : 'notes'}`, text: 'From book clubs', href: '/reports' },
    unpushed > 0 && { bad: false, title: `${unpushed} ${unpushed === 1 ? 'price is' : 'prices are'} not in Stripe yet`, text: 'Push from Plans to start charging it', href: '/plans' },
    c.denied24h > 0 && { bad: true, title: `${c.denied24h} refused or failed ${c.denied24h === 1 ? 'action' : 'actions'}`, text: 'In the last 24 hours', href: '/audit/failures' },
  ].filter((t) => t !== false);

  return (
    <section aria-labelledby="h-ov">
      <Head id="h-ov" title="Overview" />
      <div className="panel todo">
        <h2>{todo.length ? 'Needs a look' : 'Nothing needs your attention'}</h2>
        {todo.map((t) => (
          <a key={t.href + t.title} href={to(t.href)} onClick={link}>
            <span className={`dot ${t.bad ? 'bad' : 'warn'}`} />
            <b>{t.title}</b>
            <span className="meta">{t.text}</span>
            <ChevronIcon />
          </a>
        ))}
      </div>
      <dl className="panel stats">
        {[
          ['Accounts', c.total, `${c.new14.toLocaleString()} new in 14 days`],
          ['Active readers', c.active30, 'In the last 30 days'],
          ['Plus subscribers', data.plus, 'Monthly and yearly'],
          ['Books stored', s.books, `${formatBytes(s.ownBytes)} on readers’ own storage`],
        ].map(([label, n, text]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              <b>{n!.toLocaleString()}</b>
              {text}
            </dd>
          </div>
        ))}
      </dl>
      <div className="ov">
        <div className="panel pb">
          <div className="ph">
            <h2>New accounts per day</h2>
            <span className="meta">Last 14 days</span>
          </div>
          <div className="bars" role="img" aria-label={`New accounts per day: ${days.map((d) => `${d} ${byDay.get(d) ?? 0}`).join(', ')}`}>
            {days.map((d) => {
              const n = byDay.get(d) ?? 0;
              return (
                <div key={d} style={{ height: `${(n / max) * 86}%` }}>
                  <span>{n}</span>
                </div>
              );
            })}
          </div>
          <div className="axis" aria-hidden="true">
            {days.map((d) => (
              <span key={d}>{Number(d.slice(8))}</span>
            ))}
          </div>
        </div>
        <div>
          <div className="panel pb">
            <h2>Hosted storage</h2>
            <div className={`meter${used > 80 ? ' full' : ''}`} aria-hidden="true">
              <i style={{ width: `${used}%` }} />
            </div>
            <p className="meta">{formatBytes(s.hostedBytes)} of the 10 GB pool used</p>
          </div>
          <div className="panel pb">
            <div className="ph">
              <h2>Sign-up</h2>
              <a className="btn quiet" href={to('/settings')} onClick={link}>
                Change
              </a>
            </div>
            <p className="big">{MODE[data.signupMode]}</p>
            <dl className="facts">
              <div>
                <dt>Staff</dt>
                <dd>{c.staff}</dd>
              </div>
              <div>
                <dt>Suspended</dt>
                <dd>{c.suspended}</dd>
              </div>
            </dl>
          </div>
        </div>
      </div>
    </section>
  );
}
