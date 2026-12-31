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

type Hosted = 'off' | 'staff' | 'plus' | 'everyone';
const HOSTED: { mode: Hosted; title: string; text: string }[] = [
  { mode: 'off', title: 'Off', text: 'Nobody can add books to hosted storage. Books already there stay readable.' },
  { mode: 'staff', title: 'Staff only', text: 'Admins and the owner can use it. Readers use their own storage.' },
  { mode: 'plus', title: 'Plus', text: 'Plus subscribers and staff can use it. Free readers use their own storage.' },
  { mode: 'everyone', title: 'Everyone', text: 'Every reader can use it. Mind the shared 10 GB pool.' },
];
interface StorageSettings {
  hostedStorage: Hosted;
  hostedCapBytes: number | null;
}
interface VoiceSettings {
  ttsProvider: 'off' | 'azure';
  ttsRegion: string | null;
  translateAccess: Hosted;
  translateRegion: string | null;
  aiAccess: Hosted;
  features: Record<string, Hosted>;
  secrets: { stripe: boolean; stripeWebhook: boolean; azureSpeech: boolean; azureTranslator: boolean; ai: boolean };
}

interface Invite {
  id: string;
  email: string;
  expiresAt: string;
}

/** Names of what an admin can open one by one. Those the API doesn't know yet are not shown. */
const FEATURES: Record<string, { title: string; text: string }> = {
  kindle: { title: 'Moving in from Kindle', text: 'A guide for DRM-free Kindle books, and Kindle highlights placed in the right book.' },
  words: { title: 'Learning words', text: 'Saving words from a book with their sentence, and a daily review of up to 20.' },
  audio: { title: 'Audiobooks', text: 'M4B files and MP3 parts, played from the reader\'s own storage. Not kept in hosted storage.' },
  family: { title: 'Family library', text: 'Readers with Plus share books with up to 5 people they invite by email. While sign-up is by invitation, these invitations let new people in too.' },
  authors: { title: 'Books from authors', text: 'Authors you approve (Users, Make author) publish a book and give each buyer a link that works once. Any reader with a link can claim, whatever is picked here, unless it is off.' },
  clubs: { title: 'Book clubs', text: 'Readers with Plus start a club and share a link. Anyone with an account can join, with their own copy of the book. Reported notes are under Reported notes.' },
};

export function Settings({ me }: { me: Me }) {
  const [saved, setSaved] = useState<{ signupMode: Mode; allowedDomains: string[] } | null>(null);
  const [mode, setMode] = useState<Mode>('invite');
  const [domains, setDomains] = useState('');
  const [invites, setInvites] = useState<Invite[]>([]);
  const [email, setEmail] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [passkeys, setPasskeys] = useState<number | null>(null);
  const [storage, setStorage] = useState<StorageSettings | null>(null);
  const [hosted, setHosted] = useState<Hosted>('staff');
  const [cap, setCap] = useState('');
  const [voice, setVoice] = useState<VoiceSettings | null>(null);
  const [provider, setProvider] = useState<'off' | 'azure'>('off');
  const [region, setRegion] = useState('');
  const [help, setHelp] = useState<{ translateAccess: Hosted; translateRegion: string; aiAccess: Hosted }>({ translateAccess: 'off', translateRegion: '', aiAccess: 'off' });

  const loadInvites = () => adminApi<{ invites: Invite[] }>('/invites').then((r) => setInvites(r.invites));
  useEffect(() => {
    adminApi<{ signupMode: Mode; allowedDomains: string[] } & StorageSettings & VoiceSettings>('/settings').then((s) => {
      setStorage(s);
      setVoice(s);
      setProvider(s.ttsProvider);
      setRegion(s.ttsRegion ?? '');
      setHelp({ translateAccess: s.translateAccess, translateRegion: s.translateRegion ?? '', aiAccess: s.aiAccess });
      setHosted(s.hostedStorage);
      setCap(s.hostedCapBytes ? String(+(s.hostedCapBytes / 1024 ** 3).toFixed(2)) : '');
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

  const capGb = cap.trim() ? Number(cap) : null;
  const storageDirty =
    storage && (hosted !== storage.hostedStorage || (capGb === null ? null : Math.round(capGb * 1024 ** 3)) !== storage.hostedCapBytes);

  async function saveStorage(e: FormEvent) {
    e.preventDefault();
    if (capGb !== null && !(capGb > 0)) return setMsg('Enter the cap in GB, or leave it empty for no cap.');
    try {
      const r = await adminApi<StorageSettings>('/settings/storage', { method: 'PUT', body: { hostedStorage: hosted, hostedCapGb: capGb } });
      setStorage(r);
      setMsg('Hosted storage settings saved.');
    } catch (err) {
      setMsg((err as Error).message);
    }
  }

  const voiceDirty = voice && (provider !== voice.ttsProvider || (region.trim() || null) !== voice.ttsRegion);

  async function saveVoices(e: FormEvent) {
    e.preventDefault();
    try {
      const r = region.trim().toLowerCase() || null;
      await adminApi('/settings/voices', { method: 'PUT', body: { provider, region: r } });
      setVoice((v) => v && { ...v, ttsProvider: provider, ttsRegion: r });
      setMsg(provider === 'off' ? 'Cloud voices are off. Readers keep their device voices.' : 'Cloud voices saved.');
    } catch (err) {
      setMsg((err as Error).message);
    }
  }

  const helpDirty = voice && (help.translateAccess !== voice.translateAccess || (help.translateRegion.trim() || null) !== voice.translateRegion || help.aiAccess !== voice.aiAccess);
  async function saveHelp(e: FormEvent) {
    e.preventDefault();
    const next = { ...help, translateRegion: help.translateRegion.trim().toLowerCase() || null };
    try {
      await adminApi('/settings/help', { method: 'PUT', body: next });
      setVoice((v) => v && { ...v, ...next });
      setMsg('Translation and AI settings saved.');
    } catch (err) {
      setMsg((err as Error).message);
    }
  }

  const [features, setFeatures] = useState<Record<string, Hosted>>({});
  useEffect(() => setFeatures(voice?.features ?? {}), [voice?.features]);
  async function saveFeatures(e: FormEvent) {
    e.preventDefault();
    try {
      await adminApi('/settings/features', { method: 'PUT', body: features });
      setVoice((v) => v && { ...v, features });
      setMsg('New features saved.');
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

        <form className="panel" onSubmit={saveStorage}>
          <div className="ph">
            <h2>Hosted storage</h2>
            <span className="pill">{HOSTED.find((m) => m.mode === storage?.hostedStorage)?.title ?? '…'}</span>
          </div>
          <div className="mode two" role="group" aria-label="Who can use hosted storage">
            {HOSTED.map((m) => (
              <button key={m.mode} type="button" aria-pressed={hosted === m.mode} onClick={() => setHosted(m.mode)}>
                <b>{m.title}</b>
                <span>{m.text}</span>
              </button>
            ))}
          </div>
          <div className="field">
            <label htmlFor="cap">Cap per reader, in GB (optional)</label>
            <input id="cap" className="input" inputMode="decimal" placeholder="No cap" value={cap} onChange={(e) => setCap(e.target.value.replace(/[^\d.]/g, ''))} />
          </div>
          <div className="formacts">
            <button className="btn pri" type="submit" disabled={!storageDirty}>
              Save
            </button>
            <span className="sync">The free R2 pool is 10 GB, shared by everyone.</span>
          </div>
        </form>

        <form className="panel" onSubmit={saveVoices}>
          <div className="ph">
            <h2>Cloud voices</h2>
            <span className="pill">{voice ? (voice.ttsProvider === 'azure' ? 'Microsoft Azure' : 'Off') : '…'}</span>
          </div>
          <div className="mode two" role="group" aria-label="Cloud voice provider">
            <button type="button" aria-pressed={provider === 'off'} onClick={() => setProvider('off')}>
              <b>Off</b>
              <span>Everyone reads with the voices on their device. Free and private.</span>
            </button>
            <button type="button" aria-pressed={provider === 'azure'} onClick={() => setProvider('azure')}>
              <b>Microsoft Azure</b>
              <span>Plus readers can pick natural voices. The text being read is sent to Azure. 500,000 characters a month are free.</span>
            </button>
          </div>
          {provider === 'azure' && (
            <div className="field">
              <label htmlFor="reg">Azure region of your Speech resource</label>
              <input id="reg" className="input" placeholder="e.g. southeastasia" maxLength={30} value={region} onChange={(e) => setRegion(e.target.value.replace(/[^a-zA-Z0-9]/g, ''))} />
            </div>
          )}
          <div className="formacts">
            <button className="btn pri" type="submit" disabled={!voiceDirty || (provider === 'azure' && !region.trim())}>
              Save
            </button>
            <span className="sync">
              {voice?.secrets.azureSpeech ? 'AZURE_SPEECH_KEY is set.' : 'Add the AZURE_SPEECH_KEY secret to the API Worker before turning this on.'}
            </span>
          </div>
        </form>

        <form className="panel" onSubmit={saveHelp}>
          <div className="ph">
            <h2>Translation and AI</h2>
            <span className="pill">{!voice ? '…' : [voice.translateAccess !== 'off' && 'Translation', voice.aiAccess !== 'off' && 'AI'].filter(Boolean).join(' and ') || 'Off'}</span>
          </div>
          <div className="field">
            <label htmlFor="tra">Translate selected text, with Microsoft Azure</label>
            <select id="tra" className="input" value={help.translateAccess} onChange={(e) => setHelp({ ...help, translateAccess: e.target.value as Hosted })}>
              {HOSTED.map((h) => (
                <option key={h.mode} value={h.mode}>
                  {h.title}
                </option>
              ))}
            </select>
            <p className="meta">Two million characters a month are free for the whole site. Each reader gets 100,000. {voice?.secrets.azureTranslator ? 'AZURE_TRANSLATOR_KEY is set.' : 'Add the AZURE_TRANSLATOR_KEY secret to the API Worker first.'}</p>
          </div>
          {help.translateAccess !== 'off' && (
            <div className="field">
              <label htmlFor="trreg">Azure region of your Translator resource</label>
              <input id="trreg" className="input" placeholder="e.g. southeastasia" maxLength={30} value={help.translateRegion} onChange={(e) => setHelp({ ...help, translateRegion: e.target.value.replace(/[^a-zA-Z0-9]/g, '') })} />
            </div>
          )}
          <div className="field">
            <label htmlFor="aia">The story so far, people and questions, with Cloudflare Workers AI</label>
            <select id="aia" className="input" value={help.aiAccess} onChange={(e) => setHelp({ ...help, aiAccess: e.target.value as Hosted })}>
              {HOSTED.map((h) => (
                <option key={h.mode} value={h.mode}>
                  {h.title}
                </option>
              ))}
            </select>
            <p className="meta">Stops for the day before Cloudflare&apos;s free daily allowance runs out, which is about 50 answers for the whole site. Each reader gets 20 a day.</p>
          </div>
          <div className="formacts">
            <button className="btn pri" type="submit" disabled={!helpDirty || (help.translateAccess !== 'off' && !help.translateRegion.trim())}>
              Save
            </button>
            <span className="sync">Readers are asked first, book by book.</span>
          </div>
        </form>

        <form className="panel" onSubmit={saveFeatures}>
          <div className="ph">
            <h2>New features</h2>
            <span className="pill">{voice ? `${Object.values(voice.features).filter((a) => a !== 'off').length} on` : '…'}</span>
          </div>
          {Object.keys(features)
            .filter((f) => FEATURES[f])
            .map((f) => (
              <div className="field" key={f}>
                <label htmlFor={`f-${f}`}>{FEATURES[f]!.title}</label>
                <select id={`f-${f}`} className="input" value={features[f]} onChange={(e) => setFeatures({ ...features, [f]: e.target.value as Hosted })}>
                  {HOSTED.map((h) => (
                    <option key={h.mode} value={h.mode}>
                      {h.title}
                    </option>
                  ))}
                </select>
                <p className="meta">{FEATURES[f]!.text}</p>
              </div>
            ))}
          <div className="formacts">
            <button className="btn pri" type="submit" disabled={!voice || Object.keys(features).every((f) => features[f] === voice.features[f])}>
              Save
            </button>
            <span className="sync">Try each one with staff first.</span>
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

        <div className="panel">
          <div className="ph">
            <h2>Connected services</h2>
          </div>
          <div className="pb kv">
            <div>
              <span>Stripe key</span>
              <b>{voice ? (voice.secrets.stripe ? 'Set' : 'Missing') : '…'}</b>
            </div>
            <div>
              <span>Stripe webhook secret</span>
              <b>{voice ? (voice.secrets.stripeWebhook ? 'Set' : 'Missing') : '…'}</b>
            </div>
            <div>
              <span>Azure Speech key</span>
              <b>{voice ? (voice.secrets.azureSpeech ? 'Set' : 'Missing') : '…'}</b>
            </div>
            <div>
              <span>Azure Translator key</span>
              <b>{voice ? (voice.secrets.azureTranslator ? 'Set' : 'Missing') : '…'}</b>
            </div>
            <div>
              <span>Workers AI</span>
              <b>{voice ? (voice.secrets.ai ? 'Connected' : 'Missing') : '…'}</b>
            </div>
          </div>
          <div className="note">
            <LockIcon size={16} />
            <span>Keys live as encrypted secrets on the API Worker in Cloudflare. They are never shown here or sent to the browser.</span>
          </div>
        </div>

        <div className="panel off" aria-disabled="true">
          <div className="ph">
            <h2>Readium LCP books</h2>
            <span className="pill">Not available</span>
          </div>
          <div className="pb">
            <p className="meta">
              Opening LCP-protected EPUBs needs a production certificate and the LCP library from EDRLab, which they license per app. Until digibook has
              that licence, LCP books are refused at upload with a clear message, and no other DRM is removed or bypassed.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
