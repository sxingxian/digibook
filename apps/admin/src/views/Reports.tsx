import { useCallback, useEffect, useState } from 'react';
import { adminApi } from '../admin-api';
import { Ago, Head, useToast } from '../parts';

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
export function Reports({ onSettled }: { onSettled: () => void }) {
  const [list, setList] = useState<Report[] | null>(null);
  const { toast, say, fail } = useToast();
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => adminApi<{ reports: Report[] }>('/reports').then((r) => setList(r.reports), fail), [fail]);
  useEffect(() => void load(), [load]);
  async function settle(r: Report, remove: boolean) {
    setBusy(true);
    try {
      await adminApi(`/reports/${r.id}`, { method: 'POST', body: { remove } });
      say(remove ? 'The note was deleted for everyone in the club.' : 'The note stays. Its reports are cleared.');
    } catch (e) {
      fail(e);
    }
    await load();
    onSettled();
    setBusy(false);
  }
  return (
    <section aria-labelledby="h-re">
      <Head id="h-re" title="Reported notes" sub="You see the note and nothing else from the club" />
      <div className="panel">
        {list?.map((r) => (
          <article key={r.id} className="report">
            {r.quote && <q>{r.quote}</q>}
            {r.note && <p>{r.note}</p>}
            <div>
              <span className="meta">
                {r.author} in {r.club}. Reported by {r.reports === 1 ? '1 person' : `${r.reports} people`}, last <Ago at={r.at} />.
              </span>
              <span className="acts">
                <button className="btn" type="button" disabled={busy} onClick={() => void settle(r, false)}>
                  Keep
                </button>
                <button className="btn danger" type="button" disabled={busy} onClick={() => void settle(r, true)}>
                  Delete note
                </button>
              </span>
            </div>
          </article>
        ))}
        {list?.length === 0 && <p className="report none">Nothing has been reported.</p>}
      </div>
      {toast}
    </section>
  );
}
