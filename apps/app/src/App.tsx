import { api, authClient, Logo, SignIn, type Theme } from '@digibook/ui';
import { useEffect, useState } from 'react';
import { Ribbon, ThemeButton } from './components/Bits';
import { InstallBar } from './components/InstallBar';
import { Starting } from './components/Waiting';
import { LibraryIcon, PlusIcon, ReadingIcon, SearchIcon, SettingsIcon } from './icons';
import type { PlanState } from './lib/library';
import { flushNotes } from './lib/notes';
import { flushProgress } from './lib/offline';
import { clearPlaces } from './lib/place';
import { useAppUpdated } from './lib/pwa';
import { clearRoom, setCoverColor, setTheme } from './lib/room';
import { nikoAsked } from './lib/superior-niko';
import { go, link, usePath } from './router';
import { Habits } from './views/Habits';
import { Highlights } from './views/Highlights';
import { clearTime, sendTime } from './lib/clock';
import { sendQuietly } from './lib/connections';
import { Catalogue } from './views/Catalogue';
import { asked, keep } from './lib/asked';
import { ClubView, Clubs, Join } from './views/Clubs';
import { Claim, EditionView } from './views/Publish';
import { Library } from './views/Library';
import { Read } from './views/Read';
import { Reading } from './views/Reading';
import { Settings } from './views/Settings';
import { Kindle } from './views/Kindle';
import { Upload } from './views/Upload';
import { Review, Words } from './views/Words';

/** The AI service that does a job. Its tag goes back with each request and changes when the words would go somewhere else. */
export interface AiService {
  tag: string;
  name: string;
  /** Run by the people behind this digibook, on their own machine. */
  own: boolean;
  /** Most characters of a book in one request. */
  room: number;
}
export interface Tools {
  translate: AiService | false;
  ai: AiService | false;
}
export interface Me {
  id: string;
  email: string;
  name: string;
  role: string;
  theme: Theme;
  readingPrefs: Record<string, unknown>;
  plan: PlanState | null;
  /** Highlights go on to Readwise or Notion. */
  sends?: boolean;
  /** Translation and AI help: switched on by an admin, for this reader. */
  tools?: Tools;
  /** New features an admin has opened for this reader (workers/api/src/features.ts). */
  features?: string[];
  /** In a family library, or invited to one that is still waiting for an answer. */
  family?: boolean;
  invited?: boolean;
  /** In a book club. */
  clubs?: boolean;
  /** Staff let them publish books. */
  author?: boolean;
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
  { href: '/', label: 'Reading', short: 'Reading', icon: <ReadingIcon /> },
  { href: '/library', label: 'Library', short: 'Library', icon: <LibraryIcon /> },
  { href: '/upload', label: 'Add books', short: 'Add', icon: <PlusIcon /> },
  { href: '/settings', label: 'Settings', short: 'Settings', icon: <SettingsIcon /> },
];

export function App() {
  const path = usePath();
  const { data: session, isPending, error, refetch } = authClient.useSession();
  const [me, setMeState] = useState<Me | null>(null);
  const online = useOnline();
  const reading = /^\/read\/([0-9a-f-]{36})$/.exec(path)?.[1];
  const from = /^\/upload\/from\/([0-9a-f-]{36})$/.exec(path)?.[1];
  const club = /^\/club\/([0-9a-f-]{36})$/.exec(path)?.[1];
  const edition = /^\/published\/([0-9a-f-]{36})$/.exec(path)?.[1];
  const updated = useAppUpdated();
  // A phone can say it is online with nothing getting through. Only an answer from the server means signed out; no answer
  // means the reader stays in, as when offline. Kept while a new try is on its way, so an open book is not closed.
  const [cut, setCut] = useState(false);
  const failed = Boolean(error) && error?.status !== 401;
  const away = !session && (isPending ? cut : !online || failed);
  const offlineMe = away ? cachedMe() : null;
  useEffect(() => {
    if (!isPending) setCut(away);
  }, [isPending, away]);
  useEffect(() => {
    if (!away || !online) return;
    const t = setInterval(() => void refetch(), 30_000);
    return () => clearInterval(t);
  }, [away, online]);
  const setMe = (m: Me | null) => {
    setMeState(m);
    if (m) localStorage.setItem('db-me', JSON.stringify(m));
  };

  useEffect(() => {
    if (!session) return setMeState(null);
    api<{ user: Omit<Me, 'plan'>; plan: PlanState | null }>('/me')
      .then(({ user, plan }) => {
        // Someone else signed in on this device: nothing of the last reader's books may show.
        if (cachedMe() && cachedMe()!.id !== user.id) {
          clearPlaces();
          clearTime();
          clearRoom();
          localStorage.removeItem('db-books-cache');
        }
        setMe({ ...user, plan });
        setTheme(user.theme); // The account's choices follow the reader to every device.
        setCoverColor(user.readingPrefs.coverColor !== false);
      })
      .catch(() => setMeState(cachedMe()));
  }, [session?.session.id]);

  // Reading positions, highlights and bookmarks saved while offline go up when the connection is back. `me` is the
  // server's answer to who is signed in, so one reader's changes never go up as another's.
  useEffect(() => {
    if (!online || !session || me?.id !== session.user.id) return;
    void flushProgress();
    void flushNotes()
      .catch(() => {})
      .then(() => me?.sends && !reading && sendQuietly()); // On opening the app, and on closing a book.
    void sendTime();
  }, [online, session?.session.id, me?.id, me?.sends, reading]);

  useEffect(() => {
    if (isPending || offlineMe) return;
    if (!session && location.hash && (path === '/join' || path === '/claim')) keep(path);
    if (!session && path !== '/sign-in') go(`/sign-in${location.search}`, true);
    if (session && path === '/sign-in') go(asked() ?? nikoAsked() ? '/settings#superior-niko' : '/', true);
  }, [isPending, session, path, offlineMe]);

  const user = me ?? offlineMe;
  if ((isPending && !offlineMe) || (session && !me)) return <Starting path={path} known={Boolean(session ?? cachedMe())} />;
  if (!user) {
    return (
      <div className="door">
        <Spines />
        <ThemeButton onTheme={setTheme} />
        <SignIn
          title={
            <>
              Your books are open <Ribbon /> where you left them.
            </>
          }
          lede="Enter your email and we'll send you a 6-digit code. New here? The code creates your account."
          turnstileSiteKey={import.meta.env.VITE_TURNSTILE_SITE_KEY || undefined}
          onSignedIn={() => void refetch()}
        />
      </div>
    );
  }

  const changeTheme = (theme: Theme) => {
    setTheme(theme);
    setMe({ ...user, theme });
    void api('/me', { method: 'PATCH', body: { theme } }).catch(() => {});
  };
  const spot = path.startsWith('/club/') ? '/library' : edition ? '/settings' : path;
  const current = (href: string) => ((href === '/' ? !NAV.some((n) => n.href !== '/' && spot.startsWith(n.href)) : spot.startsWith(href)) ? 'page' : undefined);

  return (
    <div className="app">
      {!reading && (
        <header className="bar">
          <a href="/" onClick={link} aria-label="digibook, home">
            <Logo size={32} />
          </a>
          <nav aria-label="Main">
            {NAV.map((n) => (
              <a key={n.href} className="nv" href={n.href} onClick={link} aria-current={current(n.href)}>
                {n.label}
              </a>
            ))}
          </nav>
          <a className="icon" href="/library#search" onClick={link} aria-label="Search your library">
            <SearchIcon />
          </a>
          <ThemeButton onTheme={changeTheme} />
        </header>
      )}
      {(!online || away) && (
        <div className="offline-bar" role="status">
          {online ? "Can't reach digibook right now." : "You're offline."} Books kept on this device still open.
        </div>
      )}
      {reading ? (
        <Read id={reading} key={reading} me={user} onMe={setMe} onTheme={changeTheme} />
      ) : path.startsWith('/settings') ? (
        <Settings me={user} onTheme={changeTheme} onChanged={setMe} />
      ) : from ? (
        <Catalogue id={from} key={from} />
      ) : path === '/upload/kindle' && user.features?.includes('kindle') ? (
        <Kindle me={user} />
      ) : path.startsWith('/upload') ? (
        <Upload me={user} />
      ) : path === '/library/highlights' ? (
        <Highlights me={user} />
      ) : path === '/library/words' && user.features?.includes('words') ? (
        <Words me={user} />
      ) : path === '/library/words/review' && user.features?.includes('words') ? (
        <Review />
      ) : path === '/library/clubs' ? (
        <Clubs me={user} onChanged={setMe} />
      ) : club ? (
        <ClubView id={club} key={club} />
      ) : edition ? (
        <EditionView id={edition} key={edition} />
      ) : path === '/claim' ? (
        <Claim />
      ) : path === '/join' ? (
        <Join me={user} onChanged={setMe} />
      ) : path === '/habits' ? (
        <Habits me={user} onChanged={setMe} />
      ) : path.startsWith('/library') ? (
        <Library me={user} />
      ) : (
        <Reading me={user} />
      )}
      {updated && !reading && (
        <div className="toast update" role="status">
          A new version of digibook is ready.
          <button type="button" onClick={() => location.reload()}>
            Reload
          </button>
        </div>
      )}
      {user.invited && !updated && !reading && !path.startsWith('/settings') && (
        <div className="toast update" role="status">
          You are invited to a family library.
          <a href="/settings#family" onClick={link}>
            See it
          </a>
        </div>
      )}
      {path === '/' && !updated && !user.invited && <InstallBar />}
      {!reading && (
        <nav className="tabbar" aria-label="Main">
          {NAV.map((n) => (
            <a key={n.href} href={n.href} onClick={link} aria-current={current(n.href)}>
              {n.icon}
              <span>{n.short}</span>
            </a>
          ))}
        </nav>
      )}
    </div>
  );
}

/** The logo's three books at full size, on the shelf behind the sign-in form. */
function Spines() {
  return (
    <svg className="spines" aria-hidden="true" viewBox="0 0 620 640">
      <rect x="20" y="180" width="150" height="460" rx="10" fill="#FAFAF7" />
      <rect x="190" y="70" width="150" height="570" rx="10" fill="#93A4F5" />
      <rect x="430" y="150" width="150" height="520" rx="10" fill="#FF5533" transform="rotate(-10 430 640)" />
    </svg>
  );
}
