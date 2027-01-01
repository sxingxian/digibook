import { formatBytes } from '@digibook/ui';
import { useCallback, useEffect, useState } from 'react';
import { adminApi } from '../admin-api';
import { Ago, Dialog, Head, Pager, ReasonForm, Search, Seg, useToast } from '../parts';
import { link, to } from '../router';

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
  ['uploading', 'Unfinished'],
] as const;

/**
 * Every stored book file, without titles: staff see whose it is, how big and where, never what it is.
 * Deleting needs a reason, which goes in the audit log.
 */
export function Files({ tab }: { tab: 'files' | 'storage' }) {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>('all');
  const [page, setPage] = useState(0);
  const [data, setData] = useState<{ files: File[]; total: number; bytes: number; pageSize: number } | null>(null);
  const [sources, setSources] = useState<Source[] | null>(null);
  const [checking, setChecking] = useState<string | null>(null);
  const { toast, say, fail } = useToast();
  const [deleting, setDeleting] = useState<File | null>(null);

  const load = useCallback(() => {
    const p = new URLSearchParams({ q, page: String(page) });
    if (filter === 'uploading') p.set('status', 'uploading');
    else if (filter !== 'all') p.set('where', filter);
    adminApi<{ files: File[]; total: number; bytes: number; pageSize: number }>(`/files?${p}`).then(setData, fail);
  }, [q, filter, page, fail]);
  const loadSources = useCallback(() => adminApi<{ sources: Source[] }>('/sources').then((r) => setSources(r.sources), fail), [fail]);
  useEffect(() => {
    const t = setTimeout(load, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, q]);
  useEffect(() => void loadSources(), [loadSources]);

  async function remove(f: File, reason: string) {
    await adminApi(`/files/${f.id}`, { method: 'DELETE', body: { reason } });
    say(`The file was deleted from ${f.source}. ${f.owner} keeps their account.`);
    setDeleting(null);
    load();
    void loadSources();
  }

  async function check(s: Source) {
    setChecking(s.id);
    try {
      const r = await adminApi<{ ok: boolean; message: string }>(`/sources/${s.id}/check`, { method: 'POST' });
      if (r.ok) say(`${s.name}: ${r.message}`);
      else fail(new Error(`${s.name}: ${r.message}`));
      await loadSources();
    } catch (e) {
      fail(e);
    } finally {
      setChecking(null);
    }
  }

  const failing = sources?.filter((s) => s.status === 'failing').length ?? 0;

  return (
    <section aria-labelledby="h-fi">
      <Head id="h-fi" title="Files" sub={data ? `${data.total.toLocaleString()} ${data.total === 1 ? 'file' : 'files'}, ${formatBytes(data.bytes)}` : 'Loading…'} />
      <nav className="tabs" aria-label="Files">
        <a href={to('/files')} onClick={link} aria-current={tab === 'files' ? 'page' : undefined}>
          Book files
        </a>
        <a href={to('/files/storage')} onClick={link} aria-current={tab === 'storage' ? 'page' : undefined}>
          Storage
          {failing > 0 && <span>{failing} failing</span>}
        </a>
      </nav>
      {tab === 'files' ? (
        <>
          <div className="tools">
            <Seg
              label="Show"
              options={FILTERS}
              value={filter}
              onChange={(k) => {
                setFilter(k);
                setPage(0);
              }}
            />
            <Search
              label="Search owner email"
              value={q}
              onChange={(v) => {
                setQ(v);
                setPage(0);
              }}
            />
          </div>
          <div className="panel">
            <table>
              <thead>
                <tr>
                  <th>Owner</th>
                  <th>Type</th>
                  <th>Size</th>
                  <th>Stored in</th>
                  <th>Added</th>
                  <th className="wide">File ID</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data?.files.map((f) => (
                  <tr key={f.id}>
                    <td className="first">{f.owner}</td>
                    <td className="m">
                      {f.format.toUpperCase()}
                      {f.status === 'uploading' && <span className="warned">, unfinished</span>}
                    </td>
                    <td className="m num">{formatBytes(f.sizeBytes)}</td>
                    <td className="m">{f.source}</td>
                    <td className="desk">
                      <Ago at={f.createdAt} />
                    </td>
                    <td className="wide mono">{f.id.slice(0, 8)}</td>
                    <td className="act">
                      <button className="btn quiet danger" type="button" onClick={() => setDeleting(f)}>
                        Delete<span className="sr"> this file of {f.owner}</span>
                      </button>
                    </td>
                  </tr>
                ))}
                {data?.files.length === 0 && (
                  <tr>
                    <td colSpan={7} className="first none">
                      No files match.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {data && <Pager page={page} size={data.pageSize} total={data.total} onPage={setPage} />}
          <p className="under">Files are encrypted. Staff never see titles and can't open them.</p>
        </>
      ) : (
        <>
          <div className="panel">
            <table>
              <thead>
                <tr>
                  <th>Storage</th>
                  <th>Owner</th>
                  <th>Books</th>
                  <th>Status</th>
                  <th>Checked</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {sources?.map((s) => (
                  <tr key={s.id}>
                    <td className="first">
                      <b>{s.name}</b>
                      {s.endpoint && <small>{URL.canParse(s.endpoint) ? new URL(s.endpoint).host : s.endpoint}</small>}
                      {s.owner && <small className="phone">{s.owner}</small>}
                    </td>
                    <td className="desk">{s.owner ?? 'digibook'}</td>
                    <td className="m num">
                      {s.books.toLocaleString()}, {formatBytes(s.bytes)}
                    </td>
                    <td className="m">
                      <span className={`st ${s.status === 'ok' ? 'ok' : 'bad'}`}>{s.status === 'ok' ? 'Working' : 'Failing'}</span>
                    </td>
                    <td className="m">
                      <Ago at={s.lastCheckAt} none="Not checked yet" />
                    </td>
                    <td className="act">
                      <button className="btn quiet" type="button" disabled={checking !== null} onClick={() => void check(s)}>
                        {checking === s.id ? 'Checking…' : 'Check now'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="under">Each night up to five readers’ connections are checked. The reader gets an email when one starts failing.</p>
        </>
      )}
      {deleting && (
        <Dialog label="Delete a file" onClose={() => setDeleting(null)}>
          <h3>Delete this {deleting.format.toUpperCase()}?</h3>
          <p>
            The {formatBytes(deleting.sizeBytes)} file owned by {deleting.owner} is removed from {deleting.source}, with its highlights and reading position. It can't be undone.
          </p>
          <ReasonForm action="Delete for good" onCancel={() => setDeleting(null)} onConfirm={(reason) => remove(deleting, reason)} />
        </Dialog>
      )}
      {toast}
    </section>
  );
}
