import { authClient, formatDateTime, ThemeSwitch, api } from '@digibook/ui';
import { useEffect, useState, type FormEvent } from 'react';
import type { Me } from '../App';
import { adminApi } from '../admin-api';
import { LockIcon } from '../icons';

type Mode = 'open' | 'invite' | 'closed';
const MODES: { mode: Mode; title: string; text: string }[] = [
  { mode: 'open', title: 'Open', text: 'Anyone can sign up. Email checks stay on, and the bot check when it is set up.' },
  { mode: 'invite', title: 'Invite only', text: 'People need an invite from an admin.' },
  { mode: 'closed', title: 'Closed', text: 'No new accounts. Existing readers are not affected.' },
];

interface Invite {
  id: string;
  email: string;
  expiresAt: string;
}

export function Settings({ me }: { me: Me }) {
  const [saved, setSaved] = useState<{ signupMode: Mode; allowedDomains: string[] } | null>(null);
  const [mode, setMode] = useState<Mode>('invite');
  const [domains, setDomains] = useState('');
  const [invites, setInvites] = useState<Invite[]>([]);
  const [email, setEmail] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [passkeys, setPasskeys] = useState<number | null>(null);

  const loadInvites = () => adminApi<{ invites: Invite[] }>('/invites').then((r) => setInvites(r.invites));
  useEffect(() => {
    adminApi<{ signupMode: Mode; allowedDomains: string[] }>('/settings').then((s) => {
      setSaved(s);
      setMode(s.signupMode);
      setDomains(s.allowedDomains.join(', '));
    });
    void loadInvites();
    void authClient.passkey.listUserPasskeys().then((r) => setPasskeys(r.data?.length ?? 0));
  }, []);

  const dirty = saved && (mode !== saved.signupMode || domains.trim() !== saved.allowedDomains.join(', '));

  async function save(e: FormEvent) {
    e.preventDefault();
    try {
      const r = await adminApi<{ signupMode: Mode; allowedDomains: string[] }>('/settings', { method: 'PUT', body: { signupMode: mode, allowedDomains: domains } });
      setSaved(r);
      setDomains(r.allowedDomains.join(', '));
      setMsg('Sign-up settings saved.');
    } catch (err) {
      setMsg((err as Error).message);
    }
  }

  async function invite(e: FormEvent) {
    e.preventDefault();
    try {
      const r = await adminApi<{ sent: boolean }>('/invites', { method: 'POST', body: { email } });
      setMsg(r.sent ? `Invite sent to ${email}.` : `Invite saved for ${email}, but the email did not send. Check the Resend settings.`);
      setEmail('');
      await loadInvites();
    } catch (err) {
      setMsg((err as Error).message);
    }
  }

  async function revoke(i: Invite) {
    try {
      await adminApi(`/invites/${i.id}`, { method: 'DELETE' });
      await loadInvites();
    } catch (err) {
      setMsg((err as Error).message);
    }
  }

  async function addPasskey() {
    const r = await authClient.passkey.addPasskey({ name: 'Admin portal' });
    if (r?.error) setMsg(r.error.message ?? 'The passkey was not added.');
    else {
      setPasskeys((n) => (n ?? 0) + 1);
      setMsg('Passkey added. Use it to sign in and to confirm changes here.');
    }
  }

  return (
    <section aria-labelledby="h-se">
      <div className="head">
        <div>
          <h1 id="h-se">Settings</h1>
          <p className="sub">Changes here ask for your passkey and are written to the audit log</p>
        </div>
      </div>
      {msg && (
        <p className="meta" role="status" style={{ marginBottom: 12 }}>
          {msg}
        </p>
      )}
      <div className="cols">
        <form className="panel" onSubmit={save}>
          <div className="ph">
            <h2>Public registration</h2>
            <span className="pill">{MODES.find((m) => m.mode === saved?.signupMode)?.title ?? '…'}</span>
          </div>
          <div className="mode" role="group" aria-label="Sign-up mode">
            {MODES.map((m) => (
              <button key={m.mode} type="button" aria-pressed={mode === m.mode} onClick={() => setMode(m.mode)}>
                <b>{m.title}</b>
                <span>{m.text}</span>
              </button>
            ))}
          </div>
          <div className="field">
            <label htmlFor="dom">Only allow these email domains when open (optional)</label>
            <input id="dom" className="input" placeholder="e.g. midnightpoetry.studio, example.edu" value={domains} onChange={(e) => setDomains(e.target.value)} />
          </div>
          <div className="formacts">
            <button className="btn pri" type="submit" disabled={!dirty}>
              Save
            </button>
            <span className="sync">Invites work in every mode.</span>
          </div>
        </form>

        <div className="panel">
          <div className="ph">
            <h2>Invites</h2>
            <span className="pill">{invites.length} open</span>
          </div>
          <form className="formacts" style={{ paddingTop: 16 }} onSubmit={invite}>
            <label className="sr" htmlFor="inv">
              Email to invite
            </label>
            <input id="inv" className="input" type="email" placeholder="reader@example.com" value={email} onChange={(e) => setEmail(e.target.value)} style={{ flex: 1, minWidth: 200 }} required />
            <button className="btn pri" type="submit">
              Send invite
            </button>
          </form>
          <div className="tw">
            <table>
              <tbody>
                {invites.map((i) => (
                  <tr key={i.id}>
                    <td>{i.email}</td>
                    <td className="meta">Expires {formatDateTime(i.expiresAt)}</td>
                    <td>
                      <div className="rowact">
                        <button className="btn" type="button" onClick={() => revoke(i)}>
                          Cancel
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="cols" style={{ marginTop: 16 }}>
        <div className="panel">
          <div className="ph">
            <h2>Your sign-in</h2>
            <span className={`badge ${passkeys ? 'ok' : 'warn'}`}>
              <span className={`dot ${passkeys ? 'ok' : 'warn'}`} />
              {passkeys ? `${passkeys} passkey${passkeys === 1 ? '' : 's'}` : 'No passkey'}
            </span>
          </div>
          <div className="pb" style={{ display: 'grid', gap: 12 }}>
            <p className="meta">Passkeys for this portal are separate from the reader app. Add one here to confirm changes without waiting for email.</p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <button className="btn pri" type="button" onClick={addPasskey}>
                Add a passkey
              </button>
              <ThemeSwitch label="Your admin theme" onChange={(theme) => void api('/me', { method: 'PATCH', body: { theme } }).catch(() => {})} key={me.theme} />
            </div>
          </div>
          <div className="note">
            <LockIcon size={16} />
            <span>
              Signed in as {me.email}. Admin sessions last 8 hours. Staff see account details only, never book content.
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
