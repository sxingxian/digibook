import { api, ApiError, formatBytes, formatDateTime, Working } from '@digibook/ui';
import { useEffect, useState, type FormEvent } from 'react';
import { listSources, type Source } from '../lib/books';
import { Lines } from './Waiting';

const EMPTY = { name: '', endpoint: '', bucket: '', region: 'auto', accessKeyId: '', secretAccessKey: '' };

/** Storage sources: digibook's hosted storage when the account may use it, and the reader's own S3-compatible buckets. */
export function StoragePanel({ say }: { say: (msg: string) => void }) {
  const [sources, setSources] = useState<Source[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [unread, setUnread] = useState<string | null>(null);
  const reload = () => listSources().then(({ sources }) => setSources(sources));
  const load = () => {
    setUnread(null);
    reload().catch((e: Error) => setUnread(e.message));
  };
  useEffect(load, []);

  async function add(e: FormEvent) {
    e.preventDefault();
    setBusy('add');
    setError(null);
    try {
      await api('/storage', { method: 'POST', body: form });
      setForm(EMPTY);
      setAdding(false);
      say('Storage connected. Write, read and delete all worked.');
      await reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Not connected. Try again.');
    } finally {
      setBusy(null);
    }
  }

  async function check(s: Source) {
    setBusy(s.id);
    try {
      const r = await api<{ ok: boolean; message: string }>(`/storage/${s.id}/check`, { method: 'POST' });
      say(r.ok ? `${s.name} is healthy.` : `${s.name} failed its check: ${r.message}`);
      await reload();
    } catch (err) {
      say(err instanceof ApiError ? err.message : 'The check did not run.');
    } finally {
      setBusy(null);
    }
  }

  async function remove(s: Source) {
    setBusy('remove');
    setLeaving(s.id);
    try {
      await api(`/storage/${s.id}`, { method: 'DELETE' });
      await reload();
    } catch (err) {
      say(err instanceof ApiError ? err.message : 'Not removed.');
    } finally {
      setBusy(null);
    }
  }

  const field = (k: keyof typeof EMPTY, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div className="field">
      <label htmlFor={`st-${k}`}>{label}</label>
      <input id={`st-${k}`} className="input" required value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} autoComplete="off" spellCheck={false} {...props} />
    </div>
  );

  return (
    <section aria-labelledby="s-sto">
      <h2 id="s-sto">Storage</h2>
      {!sources && !unread && <Lines n={3} label="Loading your storage" />}
      {unread && (
        <div className="again">
          <p className="error">{unread}</p>
          <button className="btn line" type="button" onClick={load}>
            Try again
          </button>
        </div>
      )}
      {sources?.map((s) => (
        <div className="li" key={s.id}>
          <span className={`dot ${s.kind === 'r2' ? (s.usable ? 'ok' : 'warn') : s.status === 'ok' ? 'ok' : 'bad'}`} aria-hidden="true" />
          <div className="tx">
            <p>{s.kind === 'r2' ? s.name : `${s.name}, ${s.bucket}`}</p>
            <span>
              {s.kind === 'r2' && !s.usable
                ? 'Not available on your account yet'
                : `${s.books} ${s.books === 1 ? 'book' : 'books'}, ${formatBytes(s.bytes)}${s.lastCheckAt ? `, checked ${formatDateTime(s.lastCheckAt)}` : ''}`}
            </span>
          </div>
          {s.kind === 's3' && (
            <>
              <button className="btn line" type="button" disabled={busy !== null} onClick={() => check(s)}>
                <Working on={busy === s.id} label="Checking">
                  Check
                </Working>
              </button>
              <button className="btn line" type="button" disabled={busy !== null || s.books > 0} title={s.books > 0 ? 'Delete its books first' : undefined} onClick={() => remove(s)}>
                <Working on={busy === 'remove' && leaving === s.id} label="Removing">
                  Remove
                </Working>
              </button>
            </>
          )}
        </div>
      ))}
      {adding ? (
        <form onSubmit={add} className="narrow" style={{ marginTop: 20 }}>
          {field('name', 'Name', { placeholder: 'Home NAS', maxLength: 80 })}
          {field('endpoint', 'S3 endpoint', { placeholder: 'https://s3.your-tunnel.example.com', inputMode: 'url' })}
          {field('bucket', 'Bucket', { placeholder: 'books' })}
          {field('region', 'Region', { placeholder: 'auto' })}
          {field('accessKeyId', 'Access key ID')}
          {field('secretAccessKey', 'Secret access key', { type: 'password' })}
          {error && <p className="error">{error}</p>}
          <div className="acts">
            <button className="btn pri" type="submit" disabled={busy !== null}>
              <Working on={busy === 'add'} label="Testing write, read and delete">
                Test and connect
              </Working>
            </button>
            <button className="btn line" type="button" onClick={() => setAdding(false)}>
              Cancel
            </button>
          </div>
          <p className="meta">The secret key is encrypted before it is stored and is never shown again. Use a key that can only reach this bucket.</p>
        </form>
      ) : (
        <>
          <ol className="steps">
            <li>On a NAS, run an S3 gateway such as MinIO or Garage, and publish it with Cloudflare Tunnel. No router ports are opened.</li>
            <li>Or use any S3-compatible bucket, such as Backblaze B2, Wasabi or AWS S3.</li>
            <li>Paste the https address, bucket and a key scoped to that bucket. We test write, read and delete before saving.</li>
          </ol>
          <div className="acts">
            <button className="btn line" type="button" onClick={() => setAdding(true)}>
              Connect storage
            </button>
          </div>
        </>
      )}
    </section>
  );
}
