import { api, ApiError, authClient, formatDateTime, ThemeSwitch, Working, type Theme } from '@digibook/ui';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { Me } from '../App';
import { ConnectionsPanel } from '../components/ConnectionsPanel';
import { FamilyPanel } from '../components/FamilyPanel';
import { StoragePanel } from '../components/StoragePanel';
import { Lines } from '../components/Waiting';
import { BackIcon } from '../icons';
import { describeAgent, endSession, getBilling, listSessions, notesExportUrl, openPortal, price, startCheckout, type BillingPlan, type PlanState, type SessionRow } from '../lib/library';
import { clearOffline } from '../lib/offline';
import { useInstall, type InstallState } from '../lib/pwa';
import { setCoverColor } from '../lib/room';
import { nikoAsked, showNiko } from '../lib/superior-niko';
import { PublishPanel } from './Publish';
import { link, useHash } from '../router';
import { FlowPicker, FontPicker, FONTS, LayoutRows, PageColours, READING_DEFAULTS, type ReadingPrefs } from '../components/TextPanel';

interface Passkey {
  id: string;
  name?: string | null;
  createdAt: string | Date;
}

type Section = 'plan' | 'appearance' | 'reading' | 'account' | 'family' | 'security' | 'storage' | 'connections' | 'publishing' | 'data';
const SECTIONS: [Section, string][] = [
  ['plan', 'Plan'],
  ['appearance', 'Appearance'],
  ['reading', 'Reading'],
  ['account', 'Account'],
  ['family', 'Family'],
  ['security', 'Sign-in and security'],
  ['storage', 'Storage'],
  ['connections', 'Connections'],
  ['publishing', 'Publishing'],
  ['data', 'Your data'],
];

/** Ends this session and removes every offline copy and cached title from the device. */
export async function signOutHere() {
  await clearOffline();
  localStorage.removeItem('db-me');
  await authClient.signOut().catch(() => {});
  location.assign('/sign-in');
}

export function Settings({ me, onTheme, onChanged }: { me: Me; onTheme: (t: Theme) => void; onChanged: (m: Me) => void }) {
  const [passkeys, setPasskeys] = useState<Passkey[] | null>(null);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [name, setName] = useState(me.name);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // The address picks the section, so emails and Stripe can link to one. A phone without one shows the list.
  const hash = useHash();
  const sections = SECTIONS.filter(([id]) => (id === 'family' ? me.family || me.features?.includes('family') : id !== 'publishing' || me.author));
  const open = hash === 'superior-niko' ? 'data' : sections.find(([id]) => id === hash)?.[0];
  const section = open ?? 'plan';

  const say = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };
  const reload = async () => {
    const [p, s] = await Promise.all([authClient.passkey.listUserPasskeys(), listSessions().catch(() => [])]);
    setPasskeys((p.data as Passkey[] | null) ?? []);
    setSessions(s);
  };
  useEffect(() => void reload(), []);
  useEffect(() => {
    if (new URLSearchParams(location.search).get('billing') === 'done') say('Thanks. Plus turns on as soon as Stripe confirms the payment.');
  }, []);

  async function addPasskey() {
    setBusy(true);
    const res = await authClient.passkey.addPasskey({ name: deviceName() });
    setBusy(false);
    if (res?.error) say(res.error.message ?? 'The passkey was not added.');
    else {
      say('Passkey added');
      await reload();
    }
  }

  async function removePasskey(id: string) {
    if (!confirm('Remove this passkey? You can still sign in with an email code.')) return;
    const res = await authClient.passkey.deletePasskey({ id });
    if (res.error) say(res.error.message ?? 'The passkey was not removed.');
    else await reload();
  }

  async function saveName(e: FormEvent) {
    e.preventDefault();
    try {
      await api('/me', { method: 'PATCH', body: { name: name.trim() } });
      onChanged({ ...me, name: name.trim() });
      say('Saved');
    } catch (err) {
      say((err as Error).message);
    }
  }

  const prefs: ReadingPrefs = { ...READING_DEFAULTS, ...(me.readingPrefs as Partial<ReadingPrefs>) };
  const paid = me.plan?.planName;
  const now: Record<Section, string> = {
    plan: paid || (me.plan?.plus ? 'Staff' : 'Free'),
    appearance: me.readingPrefs.coverColor === false ? 'Plain light or dark' : 'Colour from cover',
    reading: `${FONTS[prefs.font]} font, ${prefs.size} px`,
    account: me.name || me.email,
    family: me.invited ? 'You have an invitation' : 'Share books with people at home',
    security: sessions.length ? `${sessions.length} ${sessions.length === 1 ? 'device' : 'devices'} signed in` : 'Passkeys and devices',
    storage: 'Where your books are kept',
    connections: 'Readwise, Notion, catalogues, KOReader',
    publishing: 'Your books, for your readers',
    data: 'Export and delete',
  };

  return (
    <main className="scroll set" data-list={!open}>
      <nav aria-label="Settings sections">
        <h1>Settings</h1>
        {sections.map(([id, label]) => (
          <a key={id} href={`#${id}`} aria-current={id === section ? 'true' : undefined}>
            <b>{label}</b>
            <span>{now[id]}</span>
          </a>
        ))}
      </nav>
      <div className="setbody" key={section}>
        <a className="btn line back" href="/settings" onClick={link}>
          <BackIcon />
          All settings
        </a>
        {section === 'plan' && <PlanPanel plan={me.plan} say={say} />}
        {section === 'appearance' && (
          <section aria-labelledby="s-look">
            <h2 id="s-look">Appearance</h2>
            <div className="li">
              <div className="tx">
                <p>App theme</p>
                <span>Auto follows your device. Saved on your account.</span>
              </div>
              <ThemeSwitch label="App theme" onChange={onTheme} key={me.theme} />
            </div>
            <CoverColorRow me={me} onChanged={onChanged} say={say} />
            <InstallRow say={say} />
          </section>
        )}
        {section === 'reading' && <ReadingPanel me={me} onChanged={onChanged} say={say} />}
        {section === 'account' && (
          <section aria-labelledby="s-acc">
            <h2 id="s-acc">Account</h2>
            <form className="narrow" onSubmit={saveName}>
              <div className="field">
                <label htmlFor="name">Name</label>
                <input id="name" className="input" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
              </div>
              <div className="field">
                <label htmlFor="em">Email</label>
                <input id="em" className="input" value={me.email} readOnly />
              </div>
              <button className="btn pri" type="submit" disabled={name.trim() === me.name}>
                Save name
              </button>
            </form>
          </section>
        )}
        {section === 'family' && <FamilyPanel me={me} say={say} onChanged={onChanged} />}
        {section === 'security' && (
          <section aria-labelledby="s-sec">
            <h2 id="s-sec">Sign-in and security</h2>
            {!passkeys && <Lines n={3} label="Loading your passkeys and devices" />}
            {passkeys?.map((p) => (
              <div className="li" key={p.id}>
                <div className="tx">
                  <p>Passkey, {p.name || 'Unnamed device'}</p>
                  <span>Added {formatDateTime(String(p.createdAt))}</span>
                </div>
                <button className="btn line" type="button" onClick={() => removePasskey(p.id)}>
                  Remove
                </button>
              </div>
            ))}
            {passkeys?.length === 0 && (
              <div className="li">
                <div className="tx">
                  <p>No passkeys yet</p>
                  <span>You sign in with a code sent to your email. A passkey is faster and can't be phished.</span>
                </div>
              </div>
            )}
            <h3 className="sh">Signed-in devices</h3>
            {sessions.map((s) => (
              <div className="li" key={s.id}>
                <div className="tx">
                  <p>{describeAgent(s.userAgent)}</p>
                  <span>
                    {s.current ? 'This device, active' : 'Active'} {formatDateTime(s.updatedAt)}
                  </span>
                </div>
                {!s.current && (
                  <button
                    className="btn line"
                    type="button"
                    onClick={async () => {
                      await endSession(s.id).catch(() => {});
                      await reload();
                      say('Signed out of that device');
                    }}
                  >
                    Sign out
                  </button>
                )}
              </div>
            ))}
            <div className="acts">
              <button className="btn pri" type="button" onClick={addPasskey} disabled={busy}>
                <Working on={busy} label="Waiting for your device">
                  Add a passkey
                </Working>
              </button>
              <button className="btn line" type="button" onClick={() => void signOutHere()}>
                Sign out
              </button>
            </div>
          </section>
        )}
        {section === 'storage' && <StoragePanel say={say} />}
        {section === 'connections' && <ConnectionsPanel say={say} onChanged={(sends) => sends !== me.sends && onChanged({ ...me, sends })} />}
        {section === 'publishing' && <PublishPanel />}
        {section === 'data' && (
          <section aria-labelledby="s-data">
            <h2 id="s-data">Your data</h2>
            <div className="li">
              <div className="tx">
                <p>Highlights and notes</p>
                <span>Every highlight, note and bookmark, grouped by book.</span>
              </div>
              <span className="acts tight">
                <a className="btn line" href={notesExportUrl('md')} download>
                  Markdown
                </a>
                <a className="btn line" href={notesExportUrl('json')} download>
                  JSON
                </a>
              </span>
            </div>
            <div className="li">
              <div className="tx">
                <p>Account export</p>
                <span>Your account, books list, reading positions, highlights and tags as JSON. Download book files from each book's details.</span>
              </div>
              <a className="btn line" href="/api/me/export" download>
                Export
              </a>
            </div>
            <NikoLink say={say} />
            <div className="li">
              <div className="tx">
                <p>Delete account</p>
                <span>Removes your books, files, highlights and plan. This can't be undone.</span>
              </div>
              <button className="btn danger" type="button" onClick={() => setDeleting(true)} disabled={me.role === 'owner'} title={me.role === 'owner' ? 'The owner account cannot be deleted here.' : undefined}>
                Delete…
              </button>
            </div>
          </section>
        )}
      </div>
      {deleting && <DeleteAccount email={me.email} onClose={() => setDeleting(false)} />}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </main>
  );
}

/** "Colour from cover": the app's colours follow the book you are reading, or stay plain. Saved on the account. */
function CoverColorRow({ me, onChanged, say }: { me: Me; onChanged: (m: Me) => void; say: (m: string) => void }) {
  const on = me.readingPrefs.coverColor !== false;
  const flip = () => {
    const readingPrefs = { ...me.readingPrefs, coverColor: !on };
    setCoverColor(!on);
    onChanged({ ...me, readingPrefs });
    void api('/me', { method: 'PATCH', body: { readingPrefs } }).catch(() => say('Not saved. Try again.'));
  };
  return (
    <div className="li">
      <div className="tx">
        <p>Colour from cover</p>
        <span>The app takes its colours from the book you are reading. Off gives plain light or dark.</span>
      </div>
      <button className="sw2" type="button" role="switch" aria-checked={on} aria-label="Colour from cover" onClick={flip} />
    </div>
  );
}

/** Superior Niko: a code to link it, or end the link (workers/api/src/routes/niko.ts). Only for someone who came from there, or is linked. */
function NikoLink({ say }: { say: (m: string) => void }) {
  const [linked, setLinked] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => void api<{ linked: boolean }>('/me/niko').then((r) => setLinked(r.linked), () => {}), []);
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    await work().catch((err) => say(err instanceof ApiError ? err.message : 'That did not work. Try again.'));
    setBusy(false);
  };
  const make = () => run(async () => setCode((await api<{ code: string }>('/me/niko', { method: 'POST', body: {} })).code));
  const end = () =>
    run(async () => {
      await api('/me/niko', { method: 'DELETE' });
      setLinked(false);
      setCode(null);
      say('Superior Niko is unlinked');
    });
  if (!linked && !nikoAsked()) return null;
  return (
    <>
      <div className="li" ref={showNiko}>
        <div className="tx">
          <p>Superior Niko{linked ? ', linked' : ''}</p>
          <span>It can see which books you're reading, how far you are, and your highlights and notes. Its AI reads your highlights and notes only if you say yes there. It never sees the rest of a book's text, and can't change anything.</span>
        </div>
        <span className="acts tight">
          <button className="btn line" type="button" disabled={busy} onClick={() => void make()}>
            <Working on={busy} label="Working">
              {code ? 'New code' : 'Make a code'}
            </Working>
          </button>
          {linked && (
            <button className="btn danger" type="button" disabled={busy} onClick={() => void end()}>
              End the link
            </button>
          )}
        </span>
      </div>
      {code && (
        <div role="status">
          <p style={{ textAlign: 'center', fontSize: 28, letterSpacing: '0.12em', margin: '8px 0' }} aria-label={[...code].join(' ')}>
            {code.slice(0, 4)}-{code.slice(4)}
          </p>
          <p className="meta" style={{ marginBottom: 12 }}>Type this code into Superior Niko, on digibook's page. It works once, for ten minutes. Only type it into your own Superior Niko.</p>
        </div>
      )}
    </>
  );
}

function PlanPanel({ plan: initial, say }: { plan: PlanState | null; say: (m: string) => void }) {
  const [data, setData] = useState<{ plan: PlanState; enabled: boolean; plans: BillingPlan[] } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => void getBilling().then(setData, () => {}), []);
  const plan = data?.plan ?? initial;

  async function go(fn: () => Promise<{ url: string }>, key: string) {
    setBusy(key);
    try {
      location.assign((await fn()).url);
    } catch (err) {
      say(err instanceof ApiError ? err.message : 'Payments are not available right now.');
      setBusy(null);
    }
  }

  const paid = plan?.planName;
  return (
    <section aria-labelledby="s-plan">
      <h2 id="s-plan">Plan</h2>
      <div className="li">
        <div className="tx">
          <p>{paid ? plan!.planName : plan?.plus ? 'Staff (Plus features included)' : 'Free'}</p>
          <span>
            {paid
              ? plan!.cancelAt
                ? `Ends on ${new Date(plan!.cancelAt).toLocaleDateString()}.`
                : plan!.status === 'past_due'
                  ? 'The last payment failed. Update your card to keep Plus.'
                  : plan!.currentPeriodEnd
                    ? `Renews on ${new Date(plan!.currentPeriodEnd).toLocaleDateString()}.`
                    : 'Active.'
              : 'Read DRM-free books and comics from your own storage, with device voices.'}
          </span>
        </div>
        {plan?.hasCustomer && (
          <button className="btn line" type="button" disabled={busy !== null} onClick={() => void go(openPortal, 'portal')}>
            <Working on={busy === 'portal'} label="Opening Stripe">
              Manage billing
            </Working>
          </button>
        )}
      </div>
      {!paid && (
        <>
          <p className="meta">Plus adds hosted storage (fair use, when it's open on this site) and natural cloud voices for reading aloud.</p>
          {data && !data.enabled && <p className="meta">Plus is not on sale yet.</p>}
          <div className="plans">
            {data?.enabled &&
              data.plans
                .filter((p) => p.available)
                .map((p) => (
                  <button key={p.id} type="button" className="plancard" disabled={busy !== null} onClick={() => void go(() => startCheckout(p.id), p.id)}>
                    <b>{price(p.priceMinor, p.currency)}</b>
                    <span>{p.interval === 'year' ? 'a year' : 'a month'}</span>
                    <small>
                      <Working on={busy === p.id} label="Opening Stripe">
                        Get {p.name}
                      </Working>
                    </small>
                  </button>
                ))}
          </div>
          {data?.enabled && <p className="meta">Payments are handled by Stripe. Your card details never reach digibook. Cancel any time.</p>}
        </>
      )}
    </section>
  );
}

function ReadingPanel({ me, onChanged, say }: { me: Me; onChanged: (m: Me) => void; say: (m: string) => void }) {
  const prefs: ReadingPrefs = { ...READING_DEFAULTS, ...(me.readingPrefs as Partial<ReadingPrefs>) };
  const set = async (p: Partial<ReadingPrefs>) => {
    const next = { ...prefs, ...p };
    onChanged({ ...me, readingPrefs: next });
    await api('/me', { method: 'PATCH', body: { readingPrefs: next } }).catch(() => say('Not saved. Try again.'));
  };
  return (
    <section aria-labelledby="s-read">
      <h2 id="s-read">Reading defaults</h2>
      <p className="meta" style={{ marginTop: 0 }}>
        Used for every book with flowing text, on every device. Changes made in a book are saved here too.
      </p>
      <div className="field">
        <span className="lbl">Page colour</span>
        <PageColours value={prefs.theme} onPick={(theme) => void set({ theme })} />
      </div>
      <div className="field">
        <label htmlFor="rd-size">Text size: {prefs.size}px</label>
        <input id="rd-size" type="range" min={14} max={30} step={1} value={prefs.size} onChange={(e) => void set({ size: Number(e.target.value) })} />
      </div>
      <div className="field">
        <label htmlFor="rd-font">Font</label>
        <FontPicker id="rd-font" value={prefs.font} onPick={(font) => void set({ font })} />
      </div>
      <div className="field">
        <span className="lbl">Layout</span>
        <FlowPicker value={prefs.flow} set={(p) => void set(p)} />
      </div>
      <LayoutRows prefs={prefs} set={(p) => void set(p)} />
    </section>
  );
}

function DeleteAccount({ email, onClose }: { email: string; onClose: () => void }) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reauth, setReauth] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ leftOnOwnStorage: number }>('/me/delete', { method: 'POST', body: { email: typed } });
      await clearOffline();
      localStorage.clear();
      location.assign(`/sign-in?deleted=${r.leftOnOwnStorage}`);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'reauth_required') setReauth(true);
      setError(err instanceof ApiError ? err.message : 'Not deleted. Try again.');
      setBusy(false);
    }
  }

  return (
    <div className="dialog" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form className="panel" role="dialog" aria-modal="true" aria-labelledby="da-h" onSubmit={submit}>
        <h2 id="da-h">Delete your account</h2>
        <p className="meta">
          This deletes every book and its file, your highlights, tags and reading positions, and cancels Plus. Files on your own storage are removed too, as far as one
          request allows; any left there can't be opened without your account. Download anything you want to keep first.
        </p>
        <div className="field">
          <label htmlFor="da-e">Type your email address to confirm</label>
          <input id="da-e" className="input" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={email} />
        </div>
        {error && <p className="error">{error}</p>}
        <div className="book-actions">
          {reauth ? (
            <button className="btn pri" type="button" onClick={() => void signOutHere()}>
              Sign in again
            </button>
          ) : (
            <button className="btn danger" type="submit" disabled={busy || typed.trim().toLowerCase() !== email.toLowerCase()}>
              <Working on={busy} label="Deleting">
                Delete everything
              </Working>
            </button>
          )}
          <button className="btn line" type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}

/** A friendly default name for a new passkey, from the browser's platform. */
function deviceName(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  if (/Mac/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows PC';
  return 'This device';
}

const HOW: Record<InstallState, ReactNode> = {
  installed: 'digibook opens full screen from your home screen or dock. Kept books work offline.',
  prompt: 'Opens full screen from your home screen or dock. Kept books work offline.',
  ios: (
    <>
      In Safari, tap <b>Share</b>, then <b>Add to Home Screen</b>. On newer iPhones, Share is behind the <b>•••</b> button.
    </>
  ),
  android: (
    <>
      Open your browser's menu, then tap <b>Add to Home screen</b> and <b>Install</b>. No such choice? It may already be installed, so look for digibook with your other apps.
    </>
  ),
  unavailable: 'Open digibook in Chrome or Edge to install it. Already installed? Look for digibook with your other apps.',
};

/** Install digibook as an app: a button where the browser offers one, the steps everywhere else. Never hidden. */
function InstallRow({ say }: { say: (msg: string) => void }) {
  const { state, install } = useInstall();
  return (
    <div className="li">
      <div className="tx">
        <p>{state === 'installed' ? 'Installed as an app' : 'Install the app'}</p>
        <span>{HOW[state]}</span>
      </div>
      {state === 'prompt' && (
        <button className="btn line" type="button" onClick={() => void install().then((ok) => ok && say('digibook is installed'))}>
          Install
        </button>
      )}
    </div>
  );
}
