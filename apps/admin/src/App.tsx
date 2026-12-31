import { api, applyTheme, authClient, BASE, Logo, SignIn, ThemeSwitch, type Theme } from '@digibook/ui';
import { useEffect, useRef, useState } from 'react';
import { setReauthHandler } from './admin-api';
import { AuditIcon, FilesIcon, PublishedIcon, ReportsIcon, LockIcon, OverviewIcon, PlansIcon, SettingsIcon, UsersIcon } from './icons';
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

const NAV = [
  { href: '/', label: 'Overview', icon: <OverviewIcon /> },
  { href: '/users', label: 'Users', icon: <UsersIcon /> },
  { href: '/plans', label: 'Plans', icon: <PlansIcon /> },
  { href: '/files', label: 'Files', icon: <FilesIcon /> },
  { href: '/published', label: 'Published books', icon: <PublishedIcon /> },
  { href: '/reports', label: 'Reported notes', icon: <ReportsIcon /> },
  { href: '/audit', label: 'Audit log', icon: <AuditIcon /> },
  { href: '/settings', label: 'Settings', icon: <SettingsIcon /> },
];

export function App() {
  const path = usePath();
  const { data: session, isPending, refetch } = authClient.useSession();
  const [me, setMe] = useState<Me | null>(null);
  const [reauth, setReauth] = useState<{ busy: boolean; error: string | null } | null>(null);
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
  const current = (href: string) => ((href === '/' ? path === '/' : path.startsWith(href)) ? 'page' : undefined);
  const view = path.startsWith('/users') ? (
    <Users me={me} />
  ) : path.startsWith('/plans') ? (
    <Plans />
  ) : path.startsWith('/files') ? (
    <Files />
  ) : path.startsWith('/published') ? (
    <Published />
  ) : path.startsWith('/reports') ? (
    <Reports />
  ) : path.startsWith('/audit') ? (
    <Audit />
  ) : path.startsWith('/settings') ? (
    <Settings me={me} />
  ) : (
    <Overview />
  );
  const ends = new Date(session.session.expiresAt);

  return (
    <div className="app">
      <aside className="side" aria-label="Admin navigation">
        <a href={to('/')} onClick={link} style={{ textDecoration: 'none' }}>
          <Logo />
        </a>
        <div className="env">Admin</div>
        {NAV.map((n) => (
          <a key={n.href} className="nav" href={to(n.href)} onClick={link} aria-current={current(n.href)}>
            {n.icon}
            {n.label}
          </a>
        ))}
        <div className="grow" />
        <div className="me">
          <span className="av" aria-hidden="true" />
          <div>
            {me.name || me.email}
            <br />
            <span style={{ color: 'var(--mute)', fontSize: 12 }}>{me.role === 'owner' ? 'Owner' : 'Admin'}</span>
          </div>
        </div>
      </aside>
      <div className="main">
        <div className="top">
          <label className="sr" htmlFor="pick">
            Section
          </label>
          <select className="pick" id="pick" value={NAV.find((n) => current(n.href))?.href ?? '/'} onChange={(e) => go(e.target.value)}>
            {NAV.map((n) => (
              <option key={n.href} value={n.href}>
                {n.label}
              </option>
            ))}
          </select>
          <span className="host">
            <LockIcon />
            {location.hostname}
            {BASE}
          </span>
          <span className="sp" />
          <span className="pill">
            <i />
            Cloudflare Access
          </span>
          <div className="tseg">
            <ThemeSwitch label="Admin theme" onChange={saveTheme} key={me.theme} />
          </div>
          <span className="pill" title={ends.toLocaleString()}>
            Session ends {ends.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </span>
          <button className="btn" type="button" onClick={() => void authClient.signOut().then(() => location.assign(to('/sign-in')))}>
            Sign out
          </button>
        </div>
        <div className="scroll">{view}</div>
      </div>
      {reauth && (
        <div className="scrim" role="presentation">
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="reauth-t">
            <h3 id="reauth-t">Confirm it's you</h3>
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
          </div>
        </div>
      )}
    </div>
  );
}
