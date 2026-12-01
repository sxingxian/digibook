import { formatDateTime } from '@digibook/ui';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { adminApi } from '../admin-api';

interface Plan {
  id: string;
  code: 'free' | 'plus';
  name: string;
  interval: 'month' | 'year' | null;
  priceMinor: number;
  currency: string;
  ttsCharsMonth: number;
  active: boolean;
  showOnPricing: boolean;
  stripePriceId: string | null;
  stripeSyncedAt: string | null;
}
interface Data {
  plans: Plan[];
  stripeProductId: string | null;
  stripeReady: boolean;
  subscribers: number;
}

const money = (p: Pick<Plan, 'priceMinor' | 'currency'>) => new Intl.NumberFormat(undefined, { style: 'currency', currency: p.currency }).format(p.priceMinor / 100);
const needsPush = (p: Plan) => p.code === 'plus' && (!p.stripeSyncedAt || (p.active && !p.stripePriceId));

/** Plans and prices. Prices are edited here and pushed to Stripe, so the Stripe dashboard is never the source of truth. */
export function Plans() {
  const [data, setData] = useState<Data | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [editing, setEditing] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => adminApi<Data>('/plans').then(setData, (e: Error) => setMsg(e.message)), []);
  useEffect(() => void load(), [load]);

  async function push() {
    setBusy(true);
    try {
      const r = await adminApi<{ pushed: string[] }>('/plans/push', { method: 'POST' });
      setMsg(r.pushed.length ? `Pushed to Stripe: ${r.pushed.join(', ')}.` : 'Stripe already matches.');
      await load();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const pending = data?.plans.filter(needsPush).length ?? 0;

  return (
    <section aria-labelledby="h-pl">
      <div className="head">
        <div>
          <h1 id="h-pl">Plans</h1>
          <p className="sub">{data ? `${data.subscribers.toLocaleString()} Plus ${data.subscribers === 1 ? 'subscriber' : 'subscribers'}` : 'Loading…'}</p>
        </div>
        <button className="btn pri" type="button" disabled={!data?.stripeReady || !pending || busy} onClick={() => void push()}>
          {busy ? 'Pushing…' : pending ? `Push ${pending} to Stripe` : 'Stripe is up to date'}
        </button>
      </div>
      {msg && (
        <p className="meta" role="status" style={{ marginBottom: 12 }}>
          {msg}
        </p>
      )}
      {data && !data.stripeReady && (
        <p className="banner warn" role="note">
          Stripe is not connected. Add the STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET secrets to the API Worker in Cloudflare, then come back to push prices.
        </p>
      )}
      <div className="panel">
        <div className="tw">
          <table className="stack">
            <thead>
              <tr>
                <th>Plan</th>
                <th>Price</th>
                <th>Voice characters a month</th>
                <th>On pricing page</th>
                <th>Stripe</th>
                <th>
                  <span className="sr">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data?.plans.map((p) => (
                <tr key={p.id}>
                  <td className="first">
                    {p.name}
                    {!p.active && <small className="meta"> (hidden)</small>}
                  </td>
                  <td data-l="Price">{p.code === 'free' ? 'Free' : `${money(p)} a ${p.interval}`}</td>
                  <td data-l="Voice">{p.code === 'plus' && p.ttsCharsMonth ? p.ttsCharsMonth.toLocaleString() : 'Device voices only'}</td>
                  <td data-l="Pricing page">{p.showOnPricing ? 'Shown' : 'Hidden'}</td>
                  <td data-l="Stripe">
                    {p.code === 'free' ? (
                      <span className="meta">Not billed</span>
                    ) : needsPush(p) ? (
                      <span className="badge warn">
                        <span className="dot warn" />
                        Not pushed
                      </span>
                    ) : (
                      <span className="badge ok" title={p.stripePriceId ?? undefined}>
                        <span className="dot ok" />
                        Synced {p.stripeSyncedAt ? formatDateTime(p.stripeSyncedAt) : ''}
                      </span>
                    )}
                  </td>
                  <td>
                    <div className="rowact">
                      <button className="btn" type="button" onClick={() => setEditing(p)}>
                        Edit
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="note">
          <span>Stripe prices can't change. A new price is made and the old one archived, and current subscribers keep the price they bought until they change plan.</span>
        </div>
      </div>
      {editing && (
        <PlanEditor
          plan={editing}
          onClose={() => setEditing(null)}
          onSaved={(m) => {
            setMsg(m);
            setEditing(null);
            void load();
          }}
        />
      )}
    </section>
  );
}

function PlanEditor({ plan, onClose, onSaved }: { plan: Plan; onClose: () => void; onSaved: (msg: string) => void }) {
  const [name, setName] = useState(plan.name);
  const [price, setPrice] = useState((plan.priceMinor / 100).toFixed(2));
  const [currency, setCurrency] = useState(plan.currency);
  const [chars, setChars] = useState(String(plan.ttsCharsMonth));
  const [active, setActive] = useState(plan.active);
  const [shown, setShown] = useState(plan.showOnPricing);
  const [error, setError] = useState<string | null>(null);
  const free = plan.code === 'free';

  async function save(e: FormEvent) {
    e.preventDefault();
    const priceMinor = free ? 0 : Math.round(Number(price) * 100);
    if (!free && !(priceMinor >= 50)) return setError('Stripe needs a price of at least 0.50.');
    try {
      await adminApi(`/plans/${plan.id}`, {
        method: 'PUT',
        body: { name: name.trim(), priceMinor, currency, ttsCharsMonth: Number(chars) || 0, active, showOnPricing: shown },
      });
      onSaved(free ? `${name.trim()} saved.` : `${name.trim()} saved. Push to Stripe to start charging the new price.`);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="scrim" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal" role="dialog" aria-modal="true" aria-labelledby="pe-t" onSubmit={save}>
        <h3 id="pe-t">Edit {plan.name}</h3>
        <div className="field" style={{ padding: 0 }}>
          <label htmlFor="pe-n">Name</label>
          <input id="pe-n" className="input" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </div>
        {!free && (
          <div className="grid2">
            <div className="field" style={{ padding: 0 }}>
              <label htmlFor="pe-p">Price a {plan.interval}</label>
              <input id="pe-p" className="input" inputMode="decimal" required value={price} onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ''))} />
            </div>
            <div className="field" style={{ padding: 0 }}>
              <label htmlFor="pe-c">Currency</label>
              <input id="pe-c" className="input" required maxLength={3} value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))} />
            </div>
          </div>
        )}
        {!free && (
        <div className="field" style={{ padding: 0 }}>
          <label htmlFor="pe-v">Cloud voice characters a month (0 for device voices only)</label>
          <input id="pe-v" className="input" inputMode="numeric" value={chars} onChange={(e) => setChars(e.target.value.replace(/\D/g, ''))} />
        </div>
        )}
        <label className="check">
          <input type="checkbox" checked={shown} onChange={(e) => setShown(e.target.checked)} />
          Show on the pricing page
        </label>
        {!free && (
          <label className="check">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
            Open to new subscribers
          </label>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="acts">
          <button className="btn" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn pri" type="submit" disabled={!name.trim()}>
            Save
          </button>
        </div>
      </form>
    </div>
  );
}
