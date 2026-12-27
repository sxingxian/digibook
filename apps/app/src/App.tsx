import { api, applyTheme, authClient, Logo, SignIn, ThemeSwitch, type Theme } from '@digibook/ui';
import { useEffect, useState } from 'react';
import { LibraryIcon, SettingsIcon, UploadIcon } from './icons';
import type { PlanState } from './lib/library';
import { flushProgress } from './lib/offline';
import { useAppUpdated } from './lib/pwa';
import { nikoAsked } from './lib/superior-niko';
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
  readingPrefs: Record<string, unknown>;
  plan: PlanState | null;
}

/** The signed-in reader, kept so the library and offline books still open with no connection. */
const cachedMe = (): Me | null => {
  try {
    return JSON.parse(localStorage.getItem('db-me') ?? 'null') as Me | null;
  } catch {
    return null;
  }
};

/** True while the browser has no connection. */
function useOnline() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(navigator.onLine);
    addEventListener('online', on);
    addEventListener('offline', on);
    return () => {
      removeEventListener('online', on);
      removeEventListener('offline', on);
    };
  }, []);
  return online;
}

const NAV = [
  { href: '/', label: 'Library', icon: <LibraryIcon /> },
  { href: '/upload', label: 'Add books', icon: <UploadIcon /> },
  { href: '/settings', label: 'Settings', icon: <SettingsIcon /> },
];

export function App() {
  const path = usePath();
  const { data: session, isPending, refetch } = authClient.useSession();
  const [me, setMeState] = useState<Me | null>(null);
  const online = useOnline();
  const updated = useAppUpdated();
  const offlineMe = !online && !session && !isPending ? cachedMe() : null;
  const setMe = (m: Me | null) => {
    setMeState(m);
    if (m) localStorage.setItem('db-me', JSON.stringify(m));
  };

  useEffect(() => {
    if (!session) return setMeState(null);
    api<{ user: Omit<Me, 'plan'>; plan: PlanState | null }>('/me')
      .then(({ user, plan }) => {
        setMe({ ...user, plan });
        applyTheme(user.theme); // The account's choice follows the reader to every device.
      })
      .catch(() => setMeState(cachedMe()));
  }, [session?.session.id]);

  // Reading positions saved while offline go up when the connection is back.
  useEffect(() => {
    if (online && session) void flushProgress();
  }, [online, session?.session.id]);

  useEffect(() => {
    if (isPending || offlineMe) return;
    if (!session && path !== '/sign-in') go(`/sign-in${location.search}`, true);
    if (session && path === '/sign-in') go(nikoAsked() ? '/settings#superior-niko' : '/', true);
  }, [isPending, session, path, offlineMe]);

  const user = me ?? offlineMe;
  if (isPending || (session && !me)) return <div className="loading">Opening your library…</div>;
  if (!user) {
    return (
      <SignIn
        title="Sign in to digibook"
        lede="Enter your email and we'll send you a 6-digit code. New here? The code creates your account."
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
        <ThemeSwitch label="App theme" onChange={saveTheme} key={user.theme} />
        <div className="me">
          <span className="av" aria-hidden="true" />
          <div>
            {user.name || user.email}
            <br />
            <span style={{ color: 'var(--mute)', fontSize: 12 }}>{user.plan?.plus && user.plan.planName ? 'Plus' : user.role === 'reader' ? 'Reader' : 'Staff'}</span>
          </div>
        </div>
      </aside>
      <div className="main">
        {!online && <div className="offline-bar" role="status">You're offline. Books kept on this device still open.</div>}
        {reading ? (
          <Read id={reading} key={reading} me={user} onMe={setMe} />
        ) : path.startsWith('/settings') ? (
          <Settings me={user} onTheme={saveTheme} onChanged={setMe} />
        ) : path.startsWith('/upload') ? (
          <Upload />
        ) : (
          <Library me={user} />
        )}
        {updated && !reading && (
          <div className="toast update" role="status">
            A new version of digibook is ready.
            <button type="button" onClick={() => location.reload()}>
              Reload
            </button>
          </div>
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
