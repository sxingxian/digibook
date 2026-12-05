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
interface PricingCopy {
  heading: string;
  free: { title: string; priceNote: string; features: string[]; cta: string };
  plus: { title: string; features: string[]; cta: string };
  footnote: string;
}
interface Data {
  plans: Plan[];
  stripeProductId: string | null;
  stripeReady: boolean;
  subscribers: number;
  copy: PricingCopy;
  copyIsDefault: boolean;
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
      {data && (
        <PricingPanel key={JSON.stringify(data.copy)} saved={data.copy} isDefault={data.copyIsDefault} plans={data.plans} onSaved={(m) => {
            setMsg(m);
            void load();
          }}
        />
      )}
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

// Same limits as the API (workers/api/src/pricing.ts), so mistakes show here before the save.
const MAX_FEATURES = 8;
const LIMITS = { heading: 120, title: 40, priceNote: 40, feature: 120, cta: 30, footnote: 400 };
const PLAIN = /^[^\u0000-\u001f\u007f<>]*$/;

function copyProblem(c: PricingCopy): string | null {
  const fields: [string, string, number][] = [
    ['Heading', c.heading, LIMITS.heading],
    ['Free card title', c.free.title, LIMITS.title],
    ['Words after the price', c.free.priceNote, LIMITS.priceNote],
    ['Free button label', c.free.cta, LIMITS.cta],
    ['Plus card title', c.plus.title, LIMITS.title],
    ['Plus button label', c.plus.cta, LIMITS.cta],
    ['Small print', c.footnote, LIMITS.footnote],
    ...c.free.features.map((f, i): [string, string, number] => [`Free feature ${i + 1}`, f, LIMITS.feature]),
    ...c.plus.features.map((f, i): [string, string, number] => [`Plus feature ${i + 1}`, f, LIMITS.feature]),
  ];
  for (const [label, value, max] of fields) {
    if (!value.trim()) return `${label} is empty.`;
    if (value.trim().length > max) return `${label} is longer than ${max} characters.`;
    if (!PLAIN.test(value)) return `${label} can't hold < or > or line breaks.`;
  }
  if (!c.free.features.length || !c.plus.features.length) return 'Each card needs at least one feature.';
  return null;
}

const trimCopy = (c: PricingCopy): PricingCopy => ({
  heading: c.heading.trim(),
  free: { title: c.free.title.trim(), priceNote: c.free.priceNote.trim(), features: c.free.features.map((f) => f.trim()), cta: c.free.cta.trim() },
  plus: { title: c.plus.title.trim(), features: c.plus.features.map((f) => f.trim()), cta: c.plus.cta.trim() },
  footnote: c.footnote.trim(),
});

/** The words on the landing page pricing section. Prices and the voice quota stay in the plans above. */
function PricingPanel({ saved, isDefault, plans, onSaved }: { saved: PricingCopy; isDefault: boolean; plans: Plan[]; onSaved: (msg: string) => void }) {
  const [copy, setCopy] = useState<PricingCopy>(saved);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(copy) !== JSON.stringify(saved);

  const month = plans.find((p) => p.code === 'plus' && p.interval === 'month' && p.active && p.showOnPricing);
  const year = plans.find((p) => p.code === 'plus' && p.interval === 'year' && p.active && p.showOnPricing);
  const monthsFree = month && year ? Math.round(12 - year.priceMinor / month.priceMinor) : 0;

  async function send(body: PricingCopy | null, done: string) {
    setBusy(true);
    setError(null);
    try {
      await adminApi('/plans/copy', { method: 'PUT', body: { copy: body } });
      onSaved(done);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function save(e: FormEvent) {
    e.preventDefault();
    const problem = copyProblem(copy);
    if (problem) return setError(problem);
    void send(trimCopy(copy), 'Pricing page saved. It shows on the landing page within a minute.');
  }

  return (
    <form className="panel" onSubmit={save} style={{ marginTop: 16 }} aria-labelledby="h-pp">
      <div className="ph">
        <div>
          <h2 id="h-pp">Pricing page</h2>
          <p className="meta" style={{ margin: '2px 0 0' }}>
            The words on the landing page pricing section. Prices, currency, the yearly saving and the voice quota come from the plans above.
          </p>
        </div>
        <span className="pill">{isDefault ? 'Default words' : 'Edited'}</span>
      </div>
      <div className="pb" style={{ display: 'grid', gap: 16 }}>
        <div className="field" style={{ padding: 0, margin: 0 }}>
          <label htmlFor="pp-h">Heading</label>
          <input id="pp-h" className="input" maxLength={LIMITS.heading} value={copy.heading} onChange={(e) => setCopy({ ...copy, heading: e.target.value })} />
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16, alignItems: 'start' }}>
          <fieldset className="panel" style={{ margin: 0, padding: 14, display: 'grid', gap: 12 }}>
            <legend style={{ padding: '0 6px', fontWeight: 600 }}>Free card</legend>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
              <div className="field" style={{ padding: 0, margin: 0 }}>
                <label htmlFor="pp-ft">Card title</label>
                <input id="pp-ft" className="input" maxLength={LIMITS.title} value={copy.free.title} onChange={(e) => setCopy({ ...copy, free: { ...copy.free, title: e.target.value } })} />
              </div>
              <div className="field" style={{ padding: 0, margin: 0 }}>
                <label htmlFor="pp-fn">Words after the price</label>
                <input id="pp-fn" className="input" maxLength={LIMITS.priceNote} value={copy.free.priceNote} onChange={(e) => setCopy({ ...copy, free: { ...copy.free, priceNote: e.target.value } })} />
              </div>
            </div>
            <Features label="Free" hint={`Features (up to ${MAX_FEATURES})`} items={copy.free.features} onChange={(features) => setCopy({ ...copy, free: { ...copy.free, features } })} />
            <div className="field" style={{ padding: 0, margin: 0 }}>
              <label htmlFor="pp-fc">Button label</label>
              <input id="pp-fc" className="input" maxLength={LIMITS.cta} value={copy.free.cta} onChange={(e) => setCopy({ ...copy, free: { ...copy.free, cta: e.target.value } })} />
            </div>
          </fieldset>
          <fieldset className="panel" style={{ margin: 0, padding: 14, display: 'grid', gap: 12 }}>
            <legend style={{ padding: '0 6px', fontWeight: 600 }}>Plus card</legend>
            <div className="field" style={{ padding: 0, margin: 0 }}>
              <label htmlFor="pp-pt">Card title</label>
              <input id="pp-pt" className="input" maxLength={LIMITS.title} value={copy.plus.title} onChange={(e) => setCopy({ ...copy, plus: { ...copy.plus, title: e.target.value } })} />
            </div>
            <Features
              label="Plus"
              hint={`Features (up to ${MAX_FEATURES}). Write {voice} where the monthly voice quota goes; that line hides when the quota is 0.`}
              items={copy.plus.features}
              onChange={(features) => setCopy({ ...copy, plus: { ...copy.plus, features } })}
            />
            <div className="field" style={{ padding: 0, margin: 0 }}>
              <label htmlFor="pp-pc">Button label</label>
              <input id="pp-pc" className="input" maxLength={LIMITS.cta} value={copy.plus.cta} onChange={(e) => setCopy({ ...copy, plus: { ...copy.plus, cta: e.target.value } })} />
            </div>
            <p className="meta" style={{ margin: 0 }}>
              Yearly badge, worked out from the prices: <b>{monthsFree > 0 ? `${monthsFree} month${monthsFree === 1 ? '' : 's'} free` : 'hidden, yearly saves nothing'}</b>
            </p>
          </fieldset>
        </div>
        <div className="field" style={{ padding: 0, margin: 0 }}>
          <label htmlFor="pp-fine">Small print under the cards</label>
          <textarea id="pp-fine" className="input" rows={2} maxLength={LIMITS.footnote} style={{ paddingBlock: 10, resize: 'vertical' }} value={copy.footnote} onChange={(e) => setCopy({ ...copy, footnote: e.target.value.replace(/\s*\n\s*/g, ' ') })} />
        </div>
        {error && (
          <p className="error" role="alert" style={{ margin: 0 }}>
            {error}
          </p>
        )}
      </div>
      <div className="formacts">
        <button className="btn pri" type="submit" disabled={!dirty || busy}>
          {busy ? 'Saving…' : 'Save pricing page'}
        </button>
        <button className="btn" type="button" disabled={isDefault || busy} onClick={() => void send(null, 'Pricing page is back to the default words.')}>
          Reset to default words
        </button>
        <span className="sync">Asks for your passkey. Every save goes in the audit log.</span>
      </div>
    </form>
  );
}

function Features({ label, hint, items, onChange }: { label: string; hint: string; items: string[]; onChange: (items: string[]) => void }) {
  const set = (i: number, v: string) => onChange(items.map((x, j) => (j === i ? v : x)));
  const move = (i: number) => onChange(items.map((x, j) => (j === i - 1 ? items[i]! : j === i ? items[i - 1]! : x)));
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <span className="meta">{hint}</span>
      <ol style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 6 }}>
        {items.map((f, i) => (
          <li key={i} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input className="input" style={{ flex: 1, minWidth: 0 }} aria-label={`${label} feature ${i + 1}`} maxLength={LIMITS.feature} value={f} onChange={(e) => set(i, e.target.value)} />
            <button className="btn" type="button" aria-label={`Move ${label} feature ${i + 1} up`} disabled={i === 0} onClick={() => move(i)}>
              ↑
            </button>
            <button className="btn" type="button" aria-label={`Remove ${label} feature ${i + 1}`} disabled={items.length === 1} onClick={() => onChange(items.filter((_, j) => j !== i))}>
              ×
            </button>
          </li>
        ))}
      </ol>
      {items.length < MAX_FEATURES && (
        <button className="btn" type="button" style={{ justifySelf: 'start' }} onClick={() => onChange([...items, ''])}>
          Add a feature
        </button>
      )}
    </div>
  );
}
