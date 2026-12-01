import { formatBytes } from '@digibook/ui';
import { useEffect, useState } from 'react';
import { adminApi } from '../admin-api';
import { link, to } from '../router';

interface Data {
  plus: number;
  failingSources: number;
  counts: { total: number; staff: number; suspended: number; new14: number; active30: number; denied24h: number };
  signupsPerDay: { day: string; n: number }[];
  signupMode: 'open' | 'invite' | 'closed';
  storage: { mode: 'off' | 'staff' | 'plus' | 'everyone'; books: number; hostedBytes: number; ownBytes: number };
}

const MODE = { open: 'Open', invite: 'Invite only', closed: 'Closed' } as const;

/** The last 14 days in Singapore time, oldest first, as YYYY-MM-DD. */
function last14(): string[] {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Singapore' });
  return Array.from({ length: 14 }, (_, i) => fmt.format(new Date(Date.now() - (13 - i) * 86400_000)));
}

export function Overview() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    adminApi<Data>('/overview').then(setData, (e: Error) => setError(e.message));
  }, []);

  if (error) return <p className="error">{error}</p>;
  if (!data) return <p className="meta">Loading…</p>;
  const days = last14();
  const byDay = new Map(data.signupsPerDay.map((d) => [d.day, d.n]));
  const max = Math.max(1, ...days.map((d) => byDay.get(d) ?? 0));
  const c = data.counts;

  return (
    <section aria-labelledby="h-ov">
      <div className="head">
        <div>
          <h1 id="h-ov">Overview</h1>
          <p className="sub">Last 14 days</p>
        </div>
      </div>
      <div className="kpis">
        <div className="panel kpi">
          <span>Accounts</span>
          <b>{c.total.toLocaleString()}</b>
          <em>+{c.new14} in 14 days</em>
        </div>
        <div className="panel kpi">
          <span>Active readers, 30 days</span>
          <b>{c.active30.toLocaleString()}</b>
          <em>Signed in to the app</em>
        </div>
        <div className="panel kpi">
          <span>Sign-up</span>
          <b>{MODE[data.signupMode]}</b>
          <em>
            <a href={to('/settings')} onClick={link} style={{ color: 'inherit' }}>
              Change in Settings
            </a>
          </em>
        </div>
        <div className={`panel kpi${data.storage.hostedBytes > 8e9 ? ' alert' : ''}`}>
          <span>Hosted storage</span>
          <b>{formatBytes(data.storage.hostedBytes)}</b>
          <em className={data.storage.hostedBytes > 8e9 ? 'bad' : ''}>
            of the 10 GB free pool · {data.storage.books.toLocaleString()} {data.storage.books === 1 ? 'book' : 'books'}
          </em>
        </div>
        <div className="panel kpi">
          <span>Plus subscribers</span>
          <b>{data.plus.toLocaleString()}</b>
          <em>
            <a href={to('/plans')} onClick={link} style={{ color: 'inherit' }}>
              Plans and prices
            </a>
          </em>
        </div>
        <div className={`panel kpi${c.denied24h ? ' alert' : ''}`}>
          <span>Refused or failed, 24 h</span>
          <b>{c.denied24h}</b>
          <em className={c.denied24h ? 'bad' : ''}>From the audit log</em>
        </div>
      </div>
      <div className="ov">
        <div className="panel">
          <div className="ph">
            <h2>New accounts per day</h2>
            <span className="pill">Singapore time</span>
          </div>
          <div className="pb">
            <div className="bars" role="img" aria-label={`New accounts per day: ${days.map((d) => `${d} ${byDay.get(d) ?? 0}`).join(', ')}`}>
              {days.map((d, i) => {
                const n = byDay.get(d) ?? 0;
                return (
                  <div key={d} className={i === 13 ? 'now' : undefined} style={{ height: `${(n / max) * 100}%` }}>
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
        </div>
        <div className="panel">
          <div className="ph">
            <h2>People</h2>
          </div>
          <div className="al">
            <span className="dot ok" />
            <div>
              <p>{c.staff} staff</p>
              <span>Admins and the owner</span>
            </div>
          </div>
          <div className="al">
            <span className={`dot ${data.failingSources ? 'bad' : 'ok'}`} />
            <div>
              <p>
                <a href={to('/files')} onClick={link} style={{ color: 'inherit' }}>
                  {data.failingSources} storage {data.failingSources === 1 ? 'connection' : 'connections'} failing
                </a>
              </p>
              <span>Readers' own storage, checked each night</span>
            </div>
          </div>
          <div className="al">
            <span className={`dot ${c.suspended ? 'warn' : 'ok'}`} />
            <div>
              <p>{c.suspended} suspended</p>
              <span>Cannot sign in until restored</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
