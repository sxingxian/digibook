import { api, authClient, ThemeSwitch } from '@digibook/ui';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Me } from '../App';
import { adminApi } from '../admin-api';
import { AccessPicker, Head, Row, Section, useToast, type Access } from '../parts';
import { AiSettings, type AiHandle, type AiSaved } from './AiSettings';

type Mode = 'open' | 'invite' | 'closed';
const MODES: { mode: Mode; title: string; text: string }[] = [
  { mode: 'open', title: 'Open', text: 'Anyone can sign up. Email checks stay on, and the bot check when it is set up.' },
  { mode: 'invite', title: 'Invite only', text: 'People need an invite from an admin.' },
  { mode: 'closed', title: 'Closed', text: 'No new accounts. Readers you have are not affected.' },
];

interface Saved extends AiSaved {
  signupMode: Mode;
  allowedDomains: string[];
  hostedStorage: Access;
  hostedCapBytes: number | null;
  features: Record<string, Access>;
  secrets: AiSaved['secrets'] & { stripe: boolean; stripeWebhook: boolean };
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
  audio: { title: 'Audiobooks', text: 'M4B files and MP3 parts, played from the reader’s own storage. Not kept in hosted storage.' },
  family: { title: 'Family library', text: 'Readers with Plus share books with up to 5 people they invite by email. While sign-up is by invitation, these invitations let new people in too.' },
  authors: { title: 'Books from authors', text: 'Authors you approve under Users give each buyer a link that works once. Any reader with a link can claim, whatever is picked here, unless it is off.' },
  clubs: { title: 'Book clubs', text: 'Readers with Plus start a club and share a link. Anyone with an account can join, with their own copy of the book.' },
};

const TOC = [
  ['signup', 'Sign-up'],
  ['storage', 'Storage'],
  ['ai', 'AI and voices'],
  ['features', 'Features'],
  ['payments', 'Payments'],
  ['you', 'Your sign-in'],
] as const;

const GB = 1024 ** 3;
const draftOf = (s: Saved) => ({
  signupMode: s.signupMode,
  domains: s.allowedDomains.join(', '),
  hostedStorage: s.hostedStorage,
  cap: s.hostedCapBytes ? String(+(s.hostedCapBytes / GB).toFixed(2)) : '',
  features: s.features,
});

export function Settings({ me }: { me: Me }) {
  const [saved, setSaved] = useState<Saved | null>(null);
  const [draft, setDraft] = useState<ReturnType<typeof draftOf> | null>(null);
  const [aiDirty, setAiDirty] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ai = useRef<AiHandle>(null);
  const { toast, say, fail } = useToast();

  useEffect(() => {
    adminApi<Saved>('/settings').then((s) => {
      setSaved(s);
      setDraft(draftOf(s));
    }, fail);
  }, [fail]);

  const was = saved && draftOf(saved);
  const signup = draft && was ? Number(draft.signupMode !== was.signupMode) + Number(draft.domains.trim() !== was.domains) : 0;
  const storage = draft && was ? Number(draft.hostedStorage !== was.hostedStorage) + Number(draft.cap.trim() !== was.cap) : 0;
  const features = draft && was ? Object.keys(draft.features).filter((f) => draft.features[f] !== was.features[f]).length : 0;
  const dirty = signup + storage + features + aiDirty;

  // Closing the tab with changes in the bar asks first.
  useEffect(() => {
    if (!dirty) return;
    const stop = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', stop);
    return () => removeEventListener('beforeunload', stop);
  }, [dirty > 0]);

  /** Saves each part that changed. A part that is refused stays in the bar; the ones before it are saved. */
  async function save(e: FormEvent) {
    e.preventDefault();
    if (!draft) return;
    const keep = (part: Partial<Saved>) => setSaved((s) => s && { ...s, ...part });
    setBusy(true);
    setError(null);
    try {
      const cap = draft.cap.trim() ? Number(draft.cap) : null;
      if (storage && cap !== null && !(cap > 0)) throw new Error('Enter the limit per reader in GB, or leave it empty.');
      if (signup) {
        const r = await adminApi<{ signupMode: Mode; allowedDomains: string[] }>('/settings', { method: 'PUT', body: { signupMode: draft.signupMode, allowedDomains: draft.domains } });
        keep({ signupMode: r.signupMode, allowedDomains: r.allowedDomains });
        setDraft((d) => d && { ...d, domains: r.allowedDomains.join(', ') });
      }
      if (storage) {
        const r = await adminApi<{ hostedStorage: Access; hostedCapBytes: number | null }>('/settings/storage', { method: 'PUT', body: { hostedStorage: draft.hostedStorage, hostedCapGb: cap } });
        const part = { hostedStorage: r.hostedStorage, hostedCapBytes: r.hostedCapBytes };
        keep(part);
        setDraft((d) => d && { ...d, cap: part.hostedCapBytes ? String(+(part.hostedCapBytes / GB).toFixed(2)) : '' });
      }
      if (features) {
        await adminApi('/settings/features', { method: 'PUT', body: draft.features });
        keep({ features: draft.features });
      }
      if (aiDirty) await ai.current?.save();
      say('Settings saved.');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function discard() {
    if (saved) setDraft(draftOf(saved));
    ai.current?.discard();
    setError(null);
  }

  if (!saved || !draft)
    return (
      <section aria-labelledby="h-se">
        <Head id="h-se" title="Settings" sub="Loading…" />
        {toast}
      </section>
    );
  const secret = (on: boolean) => <span className={`st ${on ? 'ok' : 'warn'}`}>{on ? 'Set' : 'Missing'}</span>;

  return (
    <section aria-labelledby="h-se">
      <Head id="h-se" title="Settings" sub="Saving asks for your passkey and is written to the audit log" />
      <div className="set">
        <Toc />
        <div>
          <Section id="signup" title="Sign-up" text="Who can make an account. Invites work whichever you pick.">
            <fieldset className="choice">
              <legend className="sr">Sign-up mode</legend>
              {MODES.map((m) => (
                <label key={m.mode}>
                  <input type="radio" name="mode" checked={draft.signupMode === m.mode} onChange={() => setDraft({ ...draft, signupMode: m.mode })} />
                  <b>{m.title}</b>
                  <span className="meta">{m.text}</span>
                </label>
              ))}
            </fieldset>
            <Row title="Allowed email domains" text="Only used when sign-up is open. Separate them with commas, or leave empty for any." htmlFor="dom">
              <input id="dom" className="input" placeholder="example.edu" value={draft.domains} onChange={(e) => setDraft({ ...draft, domains: e.target.value })} />
            </Row>
            <Invites say={say} fail={fail} />
          </Section>

          <Section id="storage" title="Storage" text="Keeping books on digibook’s own 10 GB pool, which everyone shares.">
            <Row title="Who can use it" text="Others use their own storage. Books already in the pool stay readable when you turn it off.">
              <AccessPicker label="Who can use hosted storage" value={draft.hostedStorage} onChange={(hostedStorage) => setDraft({ ...draft, hostedStorage })} />
            </Row>
            <Row title="Limit per reader" text="In GB. Leave empty for no limit." htmlFor="cap">
              <input id="cap" className="input" inputMode="decimal" placeholder="No limit" value={draft.cap} onChange={(e) => setDraft({ ...draft, cap: e.target.value.replace(/[^\d.]/g, '') })} />
            </Row>
          </Section>

          <AiSettings ref={ai} saved={saved} onDirty={setAiDirty} onSaved={(part) => setSaved((s) => s && { ...s, ...part })} />

          <Section id="features" title="Features" text="Try each one with staff first, then open it up.">
            {Object.keys(draft.features)
              .filter((f) => FEATURES[f])
              .map((f) => (
                <Row key={f} title={FEATURES[f]!.title} text={FEATURES[f]!.text}>
                  <AccessPicker label={`Who can use ${FEATURES[f]!.title}`} value={draft.features[f]} onChange={(a) => setDraft({ ...draft, features: { ...draft.features, [f]: a } })} />
                </Row>
              ))}
          </Section>

          <Section id="payments" title="Payments" text="Keys are encrypted secrets on the API Worker in Cloudflare. They are never shown here or sent to the browser.">
            <Row title="Stripe key">{secret(saved.secrets.stripe)}</Row>
            <Row title="Stripe webhook secret">{secret(saved.secrets.stripeWebhook)}</Row>
          </Section>

          <You me={me} say={say} fail={fail} />

          {(dirty > 0 || error) && (
            <form className="save" onSubmit={save}>
              <p role={error ? 'alert' : undefined} className={error ? 'error' : undefined}>
                {error ?? `${dirty} unsaved ${dirty === 1 ? 'change' : 'changes'}`}
              </p>
              <button className="btn" type="button" disabled={busy} onClick={discard}>
                Discard
              </button>
              <button className="btn pri" type="submit" disabled={busy || !dirty}>
                {busy ? 'Saving…' : 'Save'}
              </button>
            </form>
          )}
        </div>
      </div>
      {toast}
    </section>
  );
}

/** The list of sections, marking the one on screen. */
function Toc() {
  const ref = useRef<HTMLElement>(null);
  const [at, setAt] = useState<string>(TOC[0][0]);
  useEffect(() => {
    const main = ref.current!.closest('.main')!;
    const on = () => {
      const top = main.getBoundingClientRect().top + 160;
      const end = main.scrollTop + main.clientHeight >= main.scrollHeight - 4;
      const passed = TOC.filter(([id]) => (document.getElementById(id)?.getBoundingClientRect().top ?? Infinity) < top);
      setAt((end ? TOC.at(-1)! : (passed.at(-1) ?? TOC[0]))[0]);
    };
    main.addEventListener('scroll', on, { passive: true });
    return () => main.removeEventListener('scroll', on);
  }, []);
  // On a phone the list scrolls sideways, so keep the marked one in view.
  useEffect(() => {
    const nav = ref.current!;
    const a = nav.querySelector<HTMLElement>('[aria-current]');
    if (a) nav.scrollTo({ left: a.offsetLeft - 16 });
  }, [at]);
  return (
    <nav className="toc" aria-label="Settings sections" ref={ref}>
      {TOC.map(([id, label]) => (
        <a
          key={id}
          href={`#${id}`}
          aria-current={at === id ? 'true' : undefined}
          onClick={(e) => {
            e.preventDefault();
            document.getElementById(id)?.scrollIntoView();
          }}
        >
          {label}
        </a>
      ))}
    </nav>
  );
}

interface Says {
  say: (text: string) => void;
  fail: (e: unknown) => void;
}

function Invites({ say, fail }: Says) {
  const [invites, setInvites] = useState<Invite[]>([]);
  const [email, setEmail] = useState('');
  const load = () => adminApi<{ invites: Invite[] }>('/invites').then((r) => setInvites(r.invites), fail);
  useEffect(() => void load(), []);

  async function invite(e: FormEvent) {
    e.preventDefault();
    try {
      const r = await adminApi<{ sent: boolean }>('/invites', { method: 'POST', body: { email } });
      if (r.sent) say(`Invite sent to ${email}.`);
      else fail(new Error(`Invite saved for ${email}, but the email did not send. Check the Resend settings.`));
      setEmail('');
      await load();
    } catch (err) {
      fail(err);
    }
  }
  async function revoke(i: Invite) {
    try {
      await adminApi(`/invites/${i.id}`, { method: 'DELETE' });
      say(`The invite for ${i.email} is cancelled.`);
      await load();
    } catch (err) {
      fail(err);
    }
  }

  return (
    <>
      <Row title="Invite someone" text="They get an email with a link." htmlFor="inv">
        <form className="inv" onSubmit={invite}>
          <input id="inv" className="input" type="email" placeholder="reader@example.com" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <button className="btn" type="submit">
            Send
          </button>
        </form>
      </Row>
      {invites.map((i) => (
        <div key={i.id} className="line tight">
          <span>
            {i.email} <span className="meta">expires {new Date(i.expiresAt).toLocaleDateString('en-SG', { day: 'numeric', month: 'short' })}</span>
          </span>
          <button className="btn quiet" type="button" onClick={() => void revoke(i)}>
            Cancel<span className="sr"> the invite for {i.email}</span>
          </button>
        </div>
      ))}
    </>
  );
}

function You({ me, say, fail }: Says & { me: Me }) {
  const [passkeys, setPasskeys] = useState<number | null>(null);
  useEffect(() => void authClient.passkey.listUserPasskeys().then((r) => setPasskeys(r.data?.length ?? 0)), []);
  async function addPasskey() {
    const r = await authClient.passkey.addPasskey({ name: 'Admin portal' });
    if (r?.error) return fail(new Error(r.error.message ?? 'The passkey was not added.'));
    setPasskeys((n) => (n ?? 0) + 1);
    say('Passkey added. Use it to sign in and to confirm changes here.');
  }
  return (
    <Section id="you" title="Your sign-in" text="Only for this portal. The reader app has its own passkeys. Staff see account details, never book content.">
      <Row title="Passkeys" text={passkeys === null ? 'Loading…' : passkeys ? `You have ${passkeys}. Use one to sign in and to confirm changes.` : 'You have none. Add one to confirm changes without waiting for an email.'}>
        <button className="btn" type="button" onClick={() => void addPasskey()}>
          Add a passkey
        </button>
      </Row>
      <Row title="Theme">
        <ThemeSwitch label="Your admin theme" onChange={(theme) => void api('/me', { method: 'PATCH', body: { theme } }).catch(() => {})} key={me.theme} />
      </Row>
    </Section>
  );
}
