import { api, applyTheme, authClient, Logo, SignIn, ThemeSwitch, type Theme } from '@digibook/ui';
import { useEffect, useState } from 'react';
import { LibraryIcon, SettingsIcon, UploadIcon } from './icons';
import { go, link, usePath } from './router';
import { Library } from './views/Library';
import { Read } from './views/Read';
import { Settings } from './views/Settings';
import { Upload } from './views/Upload';

export interface Me {
  id: string;
  email: string;
  name: string;
  role: string;
  theme: Theme;
}

const NAV = [
  { href: '/', label: 'Library', icon: <LibraryIcon /> },
  { href: '/upload', label: 'Add books', icon: <UploadIcon /> },
  { href: '/settings', label: 'Settings', icon: <SettingsIcon /> },
];

export function App() {
  const path = usePath();
  const { data: session, isPending, refetch } = authClient.useSession();
  const [me, setMe] = useState<Me | null>(null);

  useEffect(() => {
    if (!session) return setMe(null);
    api<{ user: Me }>('/me')
      .then(({ user }) => {
        setMe(user);
        applyTheme(user.theme); // The account's choice follows the reader to every device.
      })
      .catch(() => setMe(null));
  }, [session?.session.id]);

  useEffect(() => {
    if (isPending) return;
    if (!session && path !== '/sign-in') go(`/sign-in${location.search}`, true);
    if (session && path === '/sign-in') go('/', true);
  }, [isPending, session, path]);

  if (isPending || (session && !me)) return <div className="loading">Opening your library…</div>;
  if (!session || !me) {
    return (
      <SignIn
        title="Sign in to digibook"
        lede="Use your passkey, or we'll email you a link. New here? The link creates your account."
        turnstileSiteKey={import.meta.env.VITE_TURNSTILE_SITE_KEY || undefined}
        onSignedIn={() => void refetch()}
      />
    );
  }

  const saveTheme = (theme: Theme) => void api('/me', { method: 'PATCH', body: { theme } }).catch(() => {});
  const current = (href: string) => ((href === '/' ? path === '/' || path.startsWith('/read/') : path.startsWith(href)) ? 'page' : undefined);
  const reading = /^\/read\/([0-9a-f-]{36})$/.exec(path)?.[1];

  return (
    <div className={`app${reading ? ' reading' : ''}`}>
      <aside className="side" aria-label="Main navigation">
        <a href="/" onClick={link} style={{ textDecoration: 'none' }}>
          <Logo />
        </a>
        {NAV.map((n) => (
          <a key={n.href} className="nav" href={n.href} onClick={link} aria-current={current(n.href)}>
            {n.icon}
            {n.label}
          </a>
        ))}
        <div className="grow" />
        <ThemeSwitch label="App theme" onChange={saveTheme} key={me.theme} />
        <div className="me">
          <span className="av" aria-hidden="true" />
          <div>
            {me.name || me.email}
            <br />
            <span style={{ color: 'var(--mute)', fontSize: 12 }}>Reader</span>
          </div>
        </div>
      </aside>
      <div className="main">
        {reading ? (
          <Read id={reading} key={reading} />
        ) : path.startsWith('/settings') ? (
          <Settings me={me} onTheme={saveTheme} onChanged={setMe} />
        ) : path.startsWith('/upload') ? (
          <Upload />
        ) : (
          <Library me={me} />
        )}
        <nav className="tabbar" aria-label="Main navigation">
          {NAV.map((n) => (
            <a key={n.href} href={n.href} onClick={link} aria-current={current(n.href)}>
              {n.icon}
              {n.label}
            </a>
          ))}
        </nav>
      </div>
    </div>
  );
}
