import { api, authClient, formatDateTime, ThemeSwitch, type Theme } from '@digibook/ui';
import { useEffect, useState, type FormEvent } from 'react';
import type { Me } from '../App';
import { StoragePanel } from '../components/StoragePanel';

interface Passkey {
  id: string;
  name?: string | null;
  createdAt: string | Date;
}

export function Settings({ me, onTheme, onChanged }: { me: Me; onTheme: (t: Theme) => void; onChanged: (m: Me) => void }) {
  const [passkeys, setPasskeys] = useState<Passkey[]>([]);
  const [sessions, setSessions] = useState(0);
  const [name, setName] = useState(me.name);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const say = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3000);
  };
  const reload = async () => {
    const [p, s] = await Promise.all([authClient.passkey.listUserPasskeys(), authClient.listSessions()]);
    setPasskeys((p.data as Passkey[] | null) ?? []);
    setSessions(s.data?.length ?? 0);
  };
  useEffect(() => void reload(), []);
  useEffect(() => {
    if (location.hash === '#storage') document.getElementById('storage-panel')?.scrollIntoView();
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
    if (!confirm('Remove this passkey? You can still sign in with an email link.')) return;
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

  return (
    <>
      <div className="top">
        <b style={{ fontWeight: 500 }}>Settings</b>
      </div>
      <div className="scroll">
        <h1>Settings</h1>
        <p className="sub">Appearance, account, security and storage</p>
        <div className="sgrid">
          <section className="panel" aria-labelledby="s-look">
            <h2 id="s-look">Appearance</h2>
            <div className="li">
              <div className="tx">
                <p>App theme</p>
                <span>Auto follows your device. Saved on your account.</span>
              </div>
              <ThemeSwitch label="App theme" onChange={onTheme} key={me.theme} />
            </div>
          </section>

          <section className="panel" aria-labelledby="s-acc">
            <h2 id="s-acc">Account</h2>
            <form onSubmit={saveName}>
              <div className="field">
                <label htmlFor="name">Name</label>
                <input id="name" className="input" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
              </div>
              <div className="field">
                <label htmlFor="em">Email</label>
                <input id="em" className="input" value={me.email} readOnly />
              </div>
              <button className="btn" type="submit" disabled={name.trim() === me.name}>
                Save
              </button>
            </form>
          </section>

          <section className="panel" aria-labelledby="s-sec">
            <h2 id="s-sec">Sign-in and security</h2>
            {passkeys.map((p) => (
              <div className="li" key={p.id}>
                <div className="tx">
                  <p>Passkey · {p.name || 'Unnamed device'}</p>
                  <span>Added {formatDateTime(String(p.createdAt))}</span>
                </div>
                <button className="link" type="button" onClick={() => removePasskey(p.id)}>
                  Remove
                </button>
              </div>
            ))}
            {passkeys.length === 0 && (
              <div className="li">
                <div className="tx">
                  <p>No passkeys yet</p>
                  <span>You sign in with an email link. A passkey is faster and can't be phished.</span>
                </div>
              </div>
            )}
            <div className="li">
              <div className="tx">
                <p>Active sessions</p>
                <span>
                  {sessions} {sessions === 1 ? 'device' : 'devices'}
                </span>
              </div>
              <button
                className="link"
                type="button"
                disabled={sessions < 2}
                onClick={async () => {
                  await authClient.revokeOtherSessions();
                  await reload();
                  say('Signed out of your other devices');
                }}
              >
                Sign out others
              </button>
            </div>
            <div className="acts">
              <button className="btn pri" type="button" onClick={addPasskey} disabled={busy}>
                {busy ? 'Waiting for your device…' : 'Add a passkey'}
              </button>
              <button className="btn" type="button" onClick={() => void authClient.signOut().then(() => location.assign('/sign-in'))}>
                Sign out
              </button>
            </div>
          </section>

          <StoragePanel say={say} />
        </div>
      </div>
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </>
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
