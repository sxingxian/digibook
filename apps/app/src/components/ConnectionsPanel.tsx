import { ApiError, formatDateTime, Working } from '@digibook/ui';
import { useEffect, useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from 'react';
import { addCatalogue, connect, disconnect, getConnections, linkKoreader, listCatalogues, removeCatalogue, sendAll, type Catalogue, type Connections, type Service } from '../lib/connections';
import { link } from '../router';
import { Lines } from './Waiting';

type Open = Service | 'catalogue' | 'koreader' | null;
const NAME = { readwise: 'Readwise', notion: 'Notion' } as const;
const said = (e: unknown) => (e instanceof ApiError ? e.message : 'That did not work. Try again.');

/** Settings, Connections: where highlights go, where books come from, and which other devices keep the place. */
export function ConnectionsPanel({ say, onChanged }: { say: (m: string) => void; onChanged: (sends: boolean) => void }) {
  const [all, setAll] = useState<Connections | null>(null);
  const [cats, setCats] = useState<Catalogue[]>([]);
  const [open, setOpen] = useState<Open>(null);
  const [unread, setUnread] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [sent, setSent] = useState(0);
  const [pair, setPair] = useState<{ server: string; username: string; password: string } | null>(null);

  const load = () => {
    setUnread(null);
    void Promise.all([getConnections(), listCatalogues()]).then(
      ([a, c]) => {
        setAll(a);
        setCats(c);
        onChanged(Boolean(a.readwise ?? a.notion));
      },
      (e: Error) => setUnread(e.message),
    );
  };
  useEffect(load, []);
  const run = async (key: string, work: () => Promise<unknown>) => {
    setBusy(key);
    await work().then(load, (e) => (say(said(e)), load()));
    setBusy(null);
  };
  const send = (kind: Service) =>
    run(kind, async () => {
      setSent(0);
      const n = await sendAll(kind, setSent);
      say(n ? `${n} ${n === 1 ? 'highlight' : 'highlights'} sent to ${NAME[kind]}` : 'Nothing new to send');
    });
  const end = (kind: Service | 'koreader', name: string) => {
    if (confirm(`Disconnect ${name}? Its key is deleted here.${kind === 'koreader' ? '' : ' What was sent stays there.'}`)) void run(kind, () => disconnect(kind).then(() => setOpen(null)));
  };

  if (!all) {
    return (
      <section aria-labelledby="s-con">
        <h2 id="s-con">Connections</h2>
        {unread ? (
          <div className="again">
            <p className="error">{unread}</p>
            <button className="btn line" type="button" onClick={load}>
              Try again
            </button>
          </div>
        ) : (
          <Lines n={4} label="Loading your connections" />
        )}
      </section>
    );
  }

  const service = (kind: Service, what: string) => {
    const c = all[kind];
    return (
      <>
        <Row
          name={NAME[kind]}
          bad={c?.status === 'failing'}
          note={!c ? what : busy === kind && sent ? `${sent} sent so far` : (c.message ?? `${c.targetName ? `To “${c.targetName}”. ` : ''}${c.sentAt ? `Last sent ${formatDateTime(c.sentAt)}` : 'Connected'}`)}
        >
          {c && c.status === 'ok' && (
            <button className="btn line" type="button" disabled={busy !== null} onClick={() => void send(kind)}>
              <Working on={busy === kind} label="Sending">
                Send now
              </Working>
            </button>
          )}
          <button className="btn line" type="button" disabled={busy !== null} aria-expanded={c ? undefined : open === kind} onClick={() => (c ? end(kind, NAME[kind]) : setOpen(open === kind ? null : kind))}>
            {c ? 'Disconnect' : 'Connect'}
          </button>
        </Row>
        {!c && open === kind && <ServiceForm kind={kind} onClose={() => setOpen(null)} onDone={() => (setOpen(null), void send(kind))} />}
      </>
    );
  };

  return (
    <section aria-labelledby="s-con">
      <h2 id="s-con">Connections</h2>
      <h3 className="sh">Send highlights to</h3>
      {service('readwise', 'Your highlights and notes, with the book and its author')}
      {service('notion', 'One page for each book')}
      <h3 className="sh">Get books from</h3>
      {cats.map((c) => (
        <Row key={c.id} name={c.name} note={new URL(c.url).hostname}>
          <button className="btn line" type="button" disabled={busy !== null} onClick={() => confirm(`Remove ${c.name}? Books you added from it stay.`) && void run(c.id, () => removeCatalogue(c.id))}>
            Remove
          </button>
          <a className="btn line" href={`/upload/from/${c.id}`} onClick={link}>
            Open
          </a>
        </Row>
      ))}
      <Row name="Add a catalogue" note="Calibre, Kavita, Project Gutenberg or any OPDS address">
        <button className="btn line" type="button" aria-expanded={open === 'catalogue'} onClick={() => setOpen(open === 'catalogue' ? null : 'catalogue')}>
          Add
        </button>
      </Row>
      {open === 'catalogue' && <CatalogueForm onClose={() => setOpen(null)} onDone={() => (setOpen(null), load())} />}
      <h3 className="sh">Read on other devices</h3>
      <Row name="KOReader" note={!all.koreader ? 'Keeps your place in step with an e-reader' : all.koreader.seenAt ? `${all.koreader.device || 'E-reader'}, last heard from ${formatDateTime(all.koreader.seenAt)}` : 'Waiting for your e-reader to sign in'}>
        {all.koreader && (
          <button className="btn line" type="button" disabled={busy !== null} onClick={() => (setPair(null), end('koreader', 'KOReader'))}>
            Disconnect
          </button>
        )}
        <button className="btn line" type="button" disabled={busy !== null} onClick={() => (!all.koreader || confirm('Make a new password? The old one stops working.')) && void run('ko', async () => setPair(await linkKoreader()))}>
          <Working on={busy === 'ko'} label="Making a password">
            {all.koreader ? 'New password' : 'Set up'}
          </Working>
        </button>
      </Row>
      {pair && all.koreader && (
        <div className="kosetup" role="status">
          <dl>
            <dt>Server</dt>
            <dd>{pair.server}</dd>
            <dt>Username</dt>
            <dd>{pair.username}</dd>
            <dt>Password</dt>
            <dd>{pair.password}</dd>
          </dl>
          <ol className="steps">
            <li>In KOReader, open a book, then Tools, Progress sync.</li>
            <li>Choose Custom sync server and type the server above.</li>
            <li>Choose Register / Login, type the username and password, then tap Login.</li>
            <li>Keep Document matching method on Binary, and use the same file in both apps.</li>
          </ol>
          <p className="meta">The password is shown only now. It can move your place in a book and nothing else.</p>
        </div>
      )}
      <p className="meta">Keys are encrypted before they are stored. Disconnecting deletes the key. New highlights are sent when you close a book.</p>
    </section>
  );
}

function Row({ name, note, bad, children }: { name: string; note: string; bad?: boolean; children: ReactNode }) {
  return (
    <div className="li">
      <div className="tx">
        <p>{name}</p>
        <span className={bad ? 'error' : undefined}>{note}</span>
      </div>
      <span className="acts tight">{children}</span>
    </div>
  );
}

/** Fields, what went wrong, and the two buttons. */
function Form({ fields, busyLabel, go, submit, help, onClose, onDone }: { fields: ({ k: string; label: string } & InputHTMLAttributes<HTMLInputElement>)[]; busyLabel: string; go: string; submit: (v: Record<string, string>) => Promise<unknown>; help: ReactNode; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await submit(v);
      onDone();
    } catch (err) {
      setError(said(err));
      setBusy(false);
    }
  }
  return (
    <form className="narrow conform" onSubmit={onSubmit}>
      {help}
      {fields.map(({ k, label, ...props }) => (
        <div className="field" key={k}>
          <label htmlFor={`cn-${k}`}>{label}</label>
          <input id={`cn-${k}`} className="input" required autoComplete="off" autoCapitalize="none" spellCheck={false} value={v[k] ?? ''} onChange={(e) => setV({ ...v, [k]: e.target.value })} {...props} />
        </div>
      ))}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="acts">
        <button className="btn pri" type="submit" disabled={busy}>
          <Working on={busy} label={busyLabel}>
            {go}
          </Working>
        </button>
        <button className="btn line" type="button" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}

const out = { target: '_blank', rel: 'noopener noreferrer' };
function ServiceForm({ kind, onClose, onDone }: { kind: Service; onClose: () => void; onDone: () => void }) {
  const readwise = kind === 'readwise';
  return (
    <Form
      onClose={onClose}
      onDone={onDone}
      go="Connect and send"
      busyLabel="Checking the key"
      submit={(v) => connect(kind, { token: v.token!, page: v.page })}
      fields={readwise ? [{ k: 'token', label: 'Readwise access token', type: 'password' }] : [{ k: 'token', label: 'Notion secret', type: 'password' }, { k: 'page', label: 'Address of the Notion page', placeholder: 'https://www.notion.so/…', inputMode: 'url' }]}
      help={
        readwise ? (
          <p className="meta">
            Copy your token from{' '}
            <a href="https://readwise.io/access_token" {...out}>
              readwise.io/access_token
            </a>
            . Every highlight you have goes there, with its note, book title and author.
          </p>
        ) : (
          <ol className="steps">
            <li>
              At{' '}
              <a href="https://www.notion.so/my-integrations" {...out}>
                notion.so/my-integrations
              </a>
              , make an internal connection for your workspace and copy its secret.
            </li>
            <li>In Notion, open the page to keep highlights in. In its menu, choose Connections and add it.</li>
            <li>Paste the secret and the page&apos;s address here. Every highlight you have goes there, with its note.</li>
          </ol>
        )
      }
    />
  );
}

function CatalogueForm({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  return (
    <Form
      onClose={onClose}
      onDone={onDone}
      go="Add"
      busyLabel="Opening the catalogue"
      submit={(v) => addCatalogue({ name: v.name ?? '', url: v.url ?? '', username: v.username ?? '', password: v.password ?? '' })}
      fields={[
        { k: 'name', label: 'Name', placeholder: 'Home Calibre', maxLength: 80, autoCapitalize: 'words' },
        { k: 'url', label: 'Address', placeholder: 'https://calibre.example.com/opds', inputMode: 'url' },
        { k: 'username', label: 'Username, if it has one', required: false },
        { k: 'password', label: 'Password', type: 'password', required: false },
      ]}
      help={<p className="meta">It has to be on the internet with https. For a Calibre at home, use a tunnel such as Cloudflare Tunnel, and set its authentication to &ldquo;basic&rdquo;.</p>}
    />
  );
}
