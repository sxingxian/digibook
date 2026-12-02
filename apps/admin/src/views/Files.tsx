import { formatBytes, formatDateTime } from '@digibook/ui';
import { useCallback, useEffect, useState } from 'react';
import { adminApi } from '../admin-api';

interface File {
  id: string;
  owner: string;
  format: string;
  sizeBytes: number;
  status: 'uploading' | 'ready';
  source: string;
  hosted: boolean;
  createdAt: string;
}
interface Source {
  id: string;
  kind: string;
  name: string;
  endpoint: string | null;
  owner: string | null;
  status: 'ok' | 'failing';
  lastCheckAt: string | null;
  books: number;
  bytes: number;
}

const FILTERS = [
  ['all', 'All'],
  ['hosted', 'Hosted'],
  ['own', 'Readers’ storage'],
  ['uploading', 'Unfinished uploads'],
] as const;

/**
 * Every stored book file, without titles: staff see whose it is, how big and where, never what it is.
 * Deleting needs a reason, which goes in the audit log.
 */
export function Files() {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>('all');
  const [page, setPage] = useState(0);
  const [data, setData] = useState<{ files: File[]; total: number; bytes: number; pageSize: number } | null>(null);
  const [sources, setSources] = useState<Source[] | null>(null);
  const [checking, setChecking] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<File | null>(null);
  const [reason, setReason] = useState('');

  const load = useCallback(() => {
    const p = new URLSearchParams({ q, page: String(page) });
    if (filter === 'uploading') p.set('status', 'uploading');
    else if (filter !== 'all') p.set('where', filter);
    adminApi<{ files: File[]; total: number; bytes: number; pageSize: number }>(`/files?${p}`).then(setData, (e: Error) => setMsg(e.message));
  }, [q, filter, page]);
  const loadSources = useCallback(() => adminApi<{ sources: Source[] }>('/sources').then((r) => setSources(r.sources), (e: Error) => setMsg(e.message)), []);
  useEffect(() => {
    const t = setTimeout(load, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, q]);
  useEffect(() => void loadSources(), [loadSources]);

  async function remove(f: File) {
    try {
      await adminApi(`/files/${f.id}`, { method: 'DELETE', body: { reason: reason.trim() } });
      setMsg(`The file was deleted from ${f.source}. ${f.owner} keeps their account.`);
      setDeleting(null);
      setReason('');
      load();
      void loadSources();
    } catch (e) {
      setMsg((e as Error).message);
    }
  }

  async function check(s: Source) {
    setChecking(s.id);
    try {
      const r = await adminApi<{ ok: boolean; message: string }>(`/sources/${s.id}/check`, { method: 'POST' });
      setMsg(`${s.name}: ${r.message}`);
      await loadSources();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setChecking(null);
    }
  }

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <section aria-labelledby="h-fi">
      <div className="head">
        <div>
          <h1 id="h-fi">Files</h1>
          <p className="sub">{data ? `${data.total.toLocaleString()} ${data.total === 1 ? 'file' : 'files'} · ${formatBytes(data.bytes)}` : 'Loading…'}</p>
        </div>
      </div>
      {msg && (
        <p className="meta" role="status" style={{ marginBottom: 12 }}>
          {msg}
        </p>
      )}
      <div className="panel">
        <div className="tools">
          <label className="search">
            <span className="sr">Search by owner email</span>
            <input
              type="search"
              placeholder="Search by owner email"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(0);
              }}
            />
          </label>
          {FILTERS.map(([k, label]) => (
            <button
              key={k}
              className="chip"
              type="button"
              aria-pressed={filter === k}
              onClick={() => {
                setFilter(k);
                setPage(0);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="tw">
          <table className="stack">
            <thead>
              <tr>
                <th>Owner</th>
                <th>Type</th>
                <th>Size</th>
                <th>Stored in</th>
                <th>Added</th>
                <th>
                  <span className="sr">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data?.files.map((f) => (
                <tr key={f.id}>
                  <td className="first">
                    {f.owner}
                    <small className="mono">{f.id.slice(0, 8)}</small>
                  </td>
                  <td data-l="Type">
                    {f.format.toUpperCase()}
                    {f.status === 'uploading' && (
                      <span className="badge warn" style={{ marginLeft: 6 }}>
                        Unfinished
                      </span>
                    )}
                  </td>
                  <td data-l="Size">{formatBytes(f.sizeBytes)}</td>
                  <td data-l="Stored in">{f.hosted ? <span className="badge role">Hosted</span> : f.source}</td>
                  <td data-l="Added">{formatDateTime(f.createdAt)}</td>
                  <td>
                    <div className="rowact">
                      <button className="btn danger" type="button" onClick={() => setDeleting(f)}>
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {data && data.files.length === 0 && (
                <tr>
                  <td colSpan={6} className="first" style={{ color: 'var(--mute)' }}>
                    No files match.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="foot">
          <span>
            Page {page + 1} of {pages}
          </span>
          <span style={{ display: 'flex', gap: 8 }}>
            <button className="btn" type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>
              Previous
            </button>
            <button className="btn" type="button" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>
              Next
            </button>
          </span>
        </div>
        <div className="note">
          <span>Book titles and authors are never shown here. Files are encrypted, so staff can't open them either.</span>
        </div>
      </div>

      <div className="panel" style={{ marginTop: 16 }}>
        <div className="ph">
          <h2>Storage</h2>
          <span className="pill">{sources ? `${sources.filter((s) => s.status === 'failing').length} failing` : '…'}</span>
        </div>
        <div className="tw">
          <table className="stack">
            <thead>
              <tr>
                <th>Name</th>
                <th>Owner</th>
                <th>Books</th>
                <th>Status</th>
                <th>Last checked</th>
                <th>
                  <span className="sr">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {sources?.map((s) => (
                <tr key={s.id}>
                  <td className="first">
                    {s.name}
                    {s.endpoint && <small>{URL.canParse(s.endpoint) ? new URL(s.endpoint).host : s.endpoint}</small>}
                  </td>
                  <td data-l="Owner">{s.owner ?? <span className="badge role">digibook</span>}</td>
                  <td data-l="Books">
                    {s.books.toLocaleString()} · {formatBytes(s.bytes)}
                  </td>
                  <td data-l="Status">
                    <span className={`badge ${s.status === 'ok' ? 'ok' : 'bad'}`}>
                      <span className={`dot ${s.status === 'ok' ? 'ok' : 'bad'}`} />
                      {s.status === 'ok' ? 'Working' : 'Failing'}
                    </span>
                  </td>
                  <td data-l="Last checked">{s.lastCheckAt ? formatDateTime(s.lastCheckAt) : 'Never'}</td>
                  <td>
                    <div className="rowact">
                      <button className="btn" type="button" disabled={checking !== null} onClick={() => void check(s)}>
                        {checking === s.id ? 'Checking…' : 'Check now'}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="note">
          <span>Each night up to five readers’ storage connections are checked, and the reader gets an email when one starts failing.</span>
        </div>
      </div>

      {deleting && (
        <div className="scrim" role="presentation">
          <form
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="fd-t"
            onSubmit={(e) => {
              e.preventDefault();
              void remove(deleting);
            }}
          >
            <h3 id="fd-t">Delete this {deleting.format.toUpperCase()}?</h3>
            <p>
              The {formatBytes(deleting.sizeBytes)} file owned by {deleting.owner} is removed from {deleting.source}, with its highlights and reading position. It can't be undone.
            </p>
            <div className="field" style={{ padding: 0 }}>
              <label htmlFor="fd-r">Reason, saved in the audit log</label>
              <input id="fd-r" className="input" autoFocus minLength={3} maxLength={300} required value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
            <div className="acts">
              <button className="btn" type="button" onClick={() => setDeleting(null)}>
                Cancel
              </button>
              <button className="btn danger" type="submit" disabled={reason.trim().length < 3}>
                Delete for good
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
