import { api, applyTheme, authClient, Logo, SignIn, ThemeSwitch, type Theme } from '@digibook/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { adminApi, setReauthHandler } from './admin-api';
import { AuditIcon, FilesIcon, PublishedIcon, ReportsIcon, MoreIcon, OverviewIcon, PlansIcon, SettingsIcon, UpDownIcon, UsersIcon } from './icons';
import { Dialog } from './parts';
import { go, link, to, usePath } from './router';
import { Audit } from './views/Audit';
import { Files } from './views/Files';
import { Published } from './views/Published';
import { Reports } from './views/Reports';
import { Overview } from './views/Overview';
import { Plans } from './views/Plans';
import { Settings } from './views/Settings';
import { Users } from './views/Users';

export interface Me {
  id: string;
  email: string;
  name: string;
  role: 'admin' | 'owner';
  theme: Theme;
}

const OVERVIEW = { href: '/', label: 'Overview', icon: <OverviewIcon /> };
const USERS = { href: '/users', label: 'Users', icon: <UsersIcon /> };
const PLANS = { href: '/plans', label: 'Plans', icon: <PlansIcon /> };
const FILES = { href: '/files', label: 'Files', icon: <FilesIcon /> };
const PUBLISHED = { href: '/published', label: 'Published books', short: 'Published', icon: <PublishedIcon /> };
const REPORTS = { href: '/reports', label: 'Reported notes', short: 'Reports', icon: <ReportsIcon /> };
const AUDIT = { href: '/audit', label: 'Audit log', short: 'Audit', icon: <AuditIcon /> };
const SETTINGS = { href: '/settings', label: 'Settings', icon: <SettingsIcon /> };
type Item = { href: string; label: string; short?: string; icon: React.ReactNode };
const NAV: { group?: string; items: Item[] }[] = [
  { items: [OVERVIEW] },
  { group: 'Readers', items: [USERS, PLANS] },
  { group: 'Books', items: [FILES, PUBLISHED] },
  { group: 'Safety', items: [REPORTS, AUDIT] },
  { items: [SETTINGS] },
];
/** On a phone the first four sit in the bar and the rest open from More. */
const BAR: Item[] = [OVERVIEW, USERS, FILES, SETTINGS];
const MORE: Item[] = [PLANS, PUBLISHED, REPORTS, AUDIT];

export function App() {
  const path = usePath();
  const { data: session, isPending, refetch } = authClient.useSession();
  const [me, setMe] = useState<Me | null>(null);
  const [reauth, setReauth] = useState<{ busy: boolean; error: string | null } | null>(null);
  const [menu, setMenu] = useState<'account' | 'more' | null>(null);
  const [reports, setReports] = useState(0);
  const main = useRef<HTMLElement>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  useEffect(() => {
    setReauthHandler(
      () =>
        new Promise<boolean>((resolve) => {
          resolver.current = resolve;
          setReauth({ busy: false, error: null });
        }),
    );
  }, []);

  useEffect(() => {
    if (!session) return setMe(null);
    api<{ user: Me }>('/me')
      .then(({ user }) => {
        setMe(user);
        applyTheme(user.theme);
      })
      .catch(() => setMe(null));
  }, [session?.session.id]);

  useEffect(() => {
    if (isPending) return;
    if (!session && path !== '/sign-in') go(`/sign-in${location.search}`, true);
    if (session && path === '/sign-in') go('/', true);
  }, [isPending, session, path]);

  const countReports = useCallback(() => adminApi<{ reports: unknown[] }>('/reports').then((r) => setReports(r.reports.length), () => {}), []);
  useEffect(() => {
    if (me) void countReports();
  }, [me?.id, countReports]);

  // A new page starts at its top, with every menu closed.
  const section = `/${path.split('/')[1] ?? ''}`;
  useEffect(() => {
    setMenu(null);
    main.current?.scrollTo(0, 0);
  }, [section]);

  if (isPending || (session && !me)) return <div className="loading">Opening the admin portal…</div>;
  if (!session || !me) {
    return (
      <SignIn
        title="digibook admin"
        lede="Staff only. We'll email a 6-digit code to the address you used for Cloudflare Access, or use the passkey you added here."
        onSignedIn={() => void refetch()}
      />
    );
  }

  const finish = (ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    setReauth(null);
  };
  const confirmPasskey = async () => {
    setReauth({ busy: true, error: null });
    const res = await authClient.signIn.passkey();
    if (res?.error) setReauth({ busy: false, error: 'That passkey did not work here. If you have not added one on this portal yet, sign out and sign in with an email link, then add one under Settings.' });
    else finish(true);
  };

  const saveTheme = (theme: Theme) => void api('/me', { method: 'PATCH', body: { theme } }).catch(() => {});
  const here = (i: Item) => section === i.href;
  const view =
    section === '/users' ? (
      <Users me={me} />
    ) : section === '/plans' ? (
      <Plans tab={path === '/plans/pricing' ? 'pricing' : 'plans'} />
    ) : section === '/files' ? (
      <Files tab={path === '/files/storage' ? 'storage' : 'files'} />
    ) : section === '/published' ? (
      <Published />
    ) : section === '/reports' ? (
      <Reports onSettled={countReports} />
    ) : section === '/audit' ? (
      <Audit key={path} failures={path === '/audit/failures'} />
    ) : section === '/settings' ? (
      <Settings me={me} />
    ) : (
      <Overview reports={reports} />
    );
  const nav = (i: Item) => (
    <a key={i.href} className="nav" href={to(i.href)} onClick={link} aria-current={here(i) ? 'page' : undefined}>
      {i.icon}
      {i.label}
      {i === REPORTS && reports > 0 && (
        <span className="cnt">
          {reports}
          <span className="sr"> to look at</span>
        </span>
      )}
    </a>
  );
  const who = (
    <>
      <span className="av own" aria-hidden="true">
        {(me.name || me.email)[0]!.toUpperCase()}
      </span>
      <span>
        {me.name || me.email}
        <small>{me.role === 'owner' ? 'Owner' : 'Admin'}</small>
      </span>
    </>
  );
  const account = (
    <>
      <dl className="facts">
        <div>
          <dt>Signed in as</dt>
          <dd>{me.email}</dd>
        </div>
        <div>
          <dt>Session ends</dt>
          <dd>{new Date(session.session.expiresAt).toLocaleTimeString('en-SG', { hour: 'numeric', minute: '2-digit' })}</dd>
        </div>
        <div>
          <dt>Protected by</dt>
          <dd>Cloudflare Access</dd>
        </div>
      </dl>
      <ThemeSwitch label="Admin theme" onChange={saveTheme} />
      <button className="btn" type="button" onClick={() => void authClient.signOut().then(() => location.assign(to('/sign-in')))}>
        Sign out
      </button>
    </>
  );
  const elsewhere = MORE.find(here);

  return (
    <div className="app">
      <aside className="side">
        <a className="home" href={to('/')} onClick={link}>
          <Logo size={24} />
          <small>Admin</small>
        </a>
        <nav aria-label="Admin sections">
          {NAV.map((g, i) => (
            <div key={i} className="grp">
              {g.group && <p>{g.group}</p>}
              {g.items.map(nav)}
            </div>
          ))}
        </nav>
        <div
          className="acct"
          onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setMenu((m) => (m === 'account' ? null : m))}
          onKeyDown={(e) => e.key === 'Escape' && setMenu(null)}
        >
          {menu === 'account' && (
            <div className="pop" id="account" tabIndex={-1}>
              {account}
            </div>
          )}
          <button className="me" type="button" aria-expanded={menu === 'account'} aria-controls="account" onClick={() => setMenu(menu === 'account' ? null : 'account')}>
            {who}
            <UpDownIcon />
          </button>
        </div>
      </aside>
      <main className="main" ref={main}>
        <div className="page" key={section}>
          {view}
        </div>
      </main>
      <nav className="tabbar" aria-label="Admin sections">
        {BAR.map((i) => (
          <a key={i.href} className="tab" href={to(i.href)} onClick={link} aria-current={here(i) ? 'page' : undefined} aria-label={i.label}>
            {i.icon}
            {here(i) && i.label}
          </a>
        ))}
        <button className="tab" type="button" aria-label={elsewhere ? `More, now on ${elsewhere.label}` : reports ? `More, ${reports} reported` : 'More'} aria-current={elsewhere ? 'page' : undefined} onClick={() => setMenu('more')}>
          <MoreIcon />
          {elsewhere ? (elsewhere.short ?? elsewhere.label) : reports > 0 && <i />}
        </button>
      </nav>
      {menu === 'more' && (
        <Dialog kind="sheet" label="More sections" onClose={() => setMenu(null)}>
          <div className="me">{who}</div>
          <nav aria-label="More sections" onClick={() => setMenu(null)}>
            {MORE.map(nav)}
          </nav>
          <div className="pop">{account}</div>
        </Dialog>
      )}
      {reauth && (
        <Dialog label="Confirm it's you" onClose={() => finish(false)}>
            <h3>Confirm it's you</h3>
            <p>Changes to people, plans, files and settings need a sign-in from the last 15 minutes. Use your passkey to continue.</p>
            {reauth.error && (
              <p className="error" role="alert">
                {reauth.error}
              </p>
            )}
            <div className="acts">
              <button className="btn" type="button" onClick={() => finish(false)}>
                Cancel
              </button>
              <button className="btn pri" type="button" onClick={confirmPasskey} disabled={reauth.busy} autoFocus>
                {reauth.busy ? 'Waiting for your passkey…' : 'Use my passkey'}
              </button>
            </div>
        </Dialog>
      )}
    </div>
  );
}
