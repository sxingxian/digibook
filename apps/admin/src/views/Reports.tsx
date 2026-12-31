import { formatDateTime } from '@digibook/ui';
import { useCallback, useEffect, useState } from 'react';
import { adminApi } from '../admin-api';

interface Report {
  id: string;
  quote: string;
  note: string;
  club: string;
  author: string;
  reports: number;
  at: string;
}

/** What club members reported. Staff see the reported note and nothing else of the club. */
export function Reports() {
  const [list, setList] = useState<Report[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => adminApi<{ reports: Report[] }>('/reports').then((r) => setList(r.reports), (e: Error) => setMsg(e.message)), []);
  useEffect(() => void load(), [load]);
  async function settle(r: Report, remove: boolean) {
    setBusy(true);
    try {
      await adminApi(`/reports/${r.id}`, { method: 'POST', body: { remove } });
      setMsg(remove ? 'The note was deleted for everyone in the club.' : 'The note stays. Its reports are cleared.');
    } catch (e) {
      setMsg((e as Error).message);
    }
    await load();
    setBusy(false);
  }
  return (
    <section aria-labelledby="h-re">
      <div className="head">
        <div>
          <h1 id="h-re">Reported notes</h1>
          <p className="sub">Notes from book clubs that a member reported</p>
        </div>
      </div>
      {msg && (
        <p className="meta" role="status" style={{ marginBottom: 12 }}>
          {msg}
        </p>
      )}
      <div className="panel">
        <div className="tw">
          <table className="stack">
            <thead>
              <tr>
                <th>Note</th>
                <th>Club</th>
                <th>Written by</th>
                <th>Reported</th>
                <th>
                  <span className="sr">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list?.map((r) => (
                <tr key={r.id}>
                  <td className="first" style={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere', maxWidth: 420 }}>
                    <div>
                      {r.quote && <q>{r.quote}</q>}
                      {r.quote && r.note && <br />}
                      {r.note}
                    </div>
                  </td>
                  <td data-l="Club">{r.club}</td>
                  <td data-l="Written by">{r.author}</td>
                  <td data-l="Reported">
                    {formatDateTime(r.at)}
                    {r.reports > 1 && ` (${r.reports} people)`}
                  </td>
                  <td>
                    <div className="rowact">
                    <button className="btn" type="button" disabled={busy} onClick={() => void settle(r, false)}>
                      Keep
                    </button>
                    <button className="btn danger" type="button" disabled={busy} onClick={() => void settle(r, true)}>
                      Delete
                    </button>
                    </div>
                  </td>
                </tr>
              ))}
              {list?.length === 0 && (
                <tr>
                  <td colSpan={5} className="first" style={{ color: 'var(--mute)' }}>Nothing has been reported.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
