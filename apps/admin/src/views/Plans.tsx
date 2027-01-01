import { formatDateTime } from '@digibook/ui';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { adminApi } from '../admin-api';
import { CloseIcon, UpIcon } from '../icons';
import { Dialog, Head, useToast } from '../parts';
import { link, to } from '../router';

export interface Plan {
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
export const needsPush = (p: Plan) => p.code === 'plus' && (!p.stripeSyncedAt || (p.active && !p.stripePriceId));

/** Plans and prices. Prices are edited here and pushed to Stripe, so the Stripe dashboard is never the source of truth. */
export function Plans({ tab }: { tab: 'plans' | 'pricing' }) {
  const [data, setData] = useState<Data | null>(null);
  const { toast, say, fail } = useToast();
  const [editing, setEditing] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => adminApi<Data>('/plans').then(setData, fail), [fail]);
  useEffect(() => void load(), [load]);

  async function push() {
    setBusy(true);
    try {
      const r = await adminApi<{ pushed: string[] }>('/plans/push', { method: 'POST' });
      say(r.pushed.length ? `Pushed to Stripe: ${r.pushed.join(', ')}.` : 'Stripe already matches.');
      await load();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  const pending = data?.plans.filter(needsPush).length ?? 0;

  return (
    <section aria-labelledby="h-pl">
      <Head id="h-pl" title="Plans" sub={data ? `${data.subscribers.toLocaleString()} Plus ${data.subscribers === 1 ? 'subscriber' : 'subscribers'}` : 'Loading…'}>
        {tab === 'plans' && data?.stripeReady && pending > 0 && (
          <button className="btn pri" type="button" disabled={busy} onClick={() => void push()}>
            {busy ? 'Pushing…' : `Push ${pending} ${pending === 1 ? 'price' : 'prices'} to Stripe`}
          </button>
        )}
      </Head>
      <nav className="tabs" aria-label="Plans">
        <a href={to('/plans')} onClick={link} aria-current={tab === 'plans' ? 'page' : undefined}>
          Plans
        </a>
        <a href={to('/plans/pricing')} onClick={link} aria-current={tab === 'pricing' ? 'page' : undefined}>
          Pricing page
        </a>
      </nav>
      {tab === 'plans' ? (
        <>
          {data && !data.stripeReady && (
            <p className="banner" role="note">
              Stripe is not connected. Add the STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET secrets to the API Worker in Cloudflare, then come back to push prices.
            </p>
          )}
          <div className="panel">
            <table>
              <thead>
                <tr>
                  <th>Plan</th>
                  <th>Price</th>
                  <th>Natural voices a month</th>
                  <th>Pricing page</th>
                  <th>Stripe</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data?.plans.map((p) => (
                  <tr key={p.id}>
                    <td className="first">
                      <b>{p.name}</b>
                      {!p.active && <small>Closed to new subscribers</small>}
                    </td>
                    <td className="side-r num">{p.code === 'free' ? 'Free' : `${money(p)} a ${p.interval}`}</td>
                    <td className="m">{p.code === 'plus' && p.ttsCharsMonth ? `${p.ttsCharsMonth.toLocaleString()} characters` : 'Device voices only'}</td>
                    <td className="desk">{p.showOnPricing ? 'Shown' : 'Hidden'}</td>
                    <td className="m">
                      {p.code === 'free' ? (
                        <span className="muted">Not billed</span>
                      ) : needsPush(p) ? (
                        <span className="st warn">Not pushed</span>
                      ) : (
                        <span className="st ok" title={p.stripeSyncedAt ? `Pushed ${formatDateTime(p.stripeSyncedAt)}` : undefined}>
                          Up to date
                        </span>
                      )}
                    </td>
                    <td className="act">
                      <button className="btn quiet" type="button" onClick={() => setEditing(p)}>
                        Edit<span className="sr"> {p.name}</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="under">Changing a price makes a new one in Stripe. People already subscribed keep the price they bought until they change plan.</p>
        </>
      ) : (
        data && (
          <PricingPanel
            key={JSON.stringify(data.copy)}
            saved={data.copy}
            isDefault={data.copyIsDefault}
            plans={data.plans}
            onSaved={(m) => {
              say(m);
              void load();
            }}
          />
        )
      )}
      {editing && (
        <PlanEditor
          plan={editing}
          onClose={() => setEditing(null)}
          onSaved={(m) => {
            say(m);
            setEditing(null);
            void load();
          }}
        />
      )}
      {toast}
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
    <Dialog label={`Edit ${plan.name}`} onClose={onClose}>
      <form onSubmit={save}>
        <h3>Edit {plan.name}</h3>
        <div className="field">
          <label htmlFor="pe-n">Name</label>
          <input id="pe-n" className="input" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </div>
        {!free && (
          <div className="grid2">
            <div className="field">
              <label htmlFor="pe-p">Price a {plan.interval}</label>
              <input id="pe-p" className="input" inputMode="decimal" required value={price} onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ''))} />
            </div>
            <div className="field">
              <label htmlFor="pe-c">Currency</label>
              <input id="pe-c" className="input" required maxLength={3} value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))} />
            </div>
          </div>
        )}
        {!free && (
        <div className="field">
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
    </Dialog>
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
  const quota = (month ?? year)?.ttsCharsMonth ?? 0;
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

  const text = (id: string, label: string, max: number, value: string, set: (v: string) => void) => (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} className="input" maxLength={max} value={value} onChange={(e) => set(e.target.value)} />
    </div>
  );
  const free = (part: Partial<PricingCopy['free']>) => setCopy({ ...copy, free: { ...copy.free, ...part } });
  const plus = (part: Partial<PricingCopy['plus']>) => setCopy({ ...copy, plus: { ...copy.plus, ...part } });

  return (
    <form onSubmit={save} aria-label="Pricing page">
      <div className="edit">
        <div>
          {text('pp-h', 'Heading', LIMITS.heading, copy.heading, (heading) => setCopy({ ...copy, heading }))}
          <fieldset>
            <legend>Free card</legend>
            <div className="pair">
              {text('pp-ft', 'Title', LIMITS.title, copy.free.title, (title) => free({ title }))}
              {text('pp-fn', 'Words after the price', LIMITS.priceNote, copy.free.priceNote, (priceNote) => free({ priceNote }))}
            </div>
            <Features label="Free" items={copy.free.features} onChange={(features) => free({ features })} />
            {text('pp-fc', 'Button', LIMITS.cta, copy.free.cta, (cta) => free({ cta }))}
          </fieldset>
          <fieldset>
            <legend>Plus card</legend>
            {text('pp-pt', 'Title', LIMITS.title, copy.plus.title, (title) => plus({ title }))}
            <Features label="Plus" hint="Write {voice} where the monthly voice quota goes. That line hides when the quota is 0." items={copy.plus.features} onChange={(features) => plus({ features })} />
            {text('pp-pc', 'Button', LIMITS.cta, copy.plus.cta, (cta) => plus({ cta }))}
          </fieldset>
          <fieldset>
            <legend>Small print</legend>
            <textarea aria-label="Small print under the cards" className="input" rows={3} maxLength={LIMITS.footnote} value={copy.footnote} onChange={(e) => setCopy({ ...copy, footnote: e.target.value.replace(/\s*\n\s*/g, ' ') })} />
          </fieldset>
          {!isDefault && (
            <button className="btn quiet" type="button" disabled={busy} onClick={() => void send(null, 'Pricing page is back to the default words.')}>
              Go back to the default words
            </button>
          )}
        </div>
        <div className="prev" aria-label="Preview">
          <p className="meta">How it reads on the landing page</p>
          <p className="big">{copy.heading}</p>
          <div className="panel">
            <h2>{copy.free.title}</h2>
            <p>
              <span className="big">{new Intl.NumberFormat(undefined, { style: 'currency', currency: month?.currency ?? 'SGD', maximumFractionDigits: 0 }).format(0)}</span> {copy.free.priceNote}
            </p>
            <ul>
              {copy.free.features.map((f, i) => (
                <li key={i}>{f}</li>
              ))}
            </ul>
            <span className="btn">{copy.free.cta}</span>
          </div>
          <div className="panel">
            <h2>{copy.plus.title}</h2>
            {month && (
              <p>
                <span className="big">{money(month)}</span> a month
              </p>
            )}
            {year && (
              <p>
                or {money(year)} a year{monthsFree > 0 && `, ${monthsFree} ${monthsFree === 1 ? 'month' : 'months'} free`}
              </p>
            )}
            <ul>
              {copy.plus.features
                .filter((f) => !f.includes('{voice}') || quota)
                .map((f, i) => (
                  <li key={i}>{f.replaceAll('{voice}', quota.toLocaleString('en-SG'))}</li>
                ))}
            </ul>
            <span className="btn pri">{copy.plus.cta}</span>
          </div>
          <p className="meta">{copy.footnote}</p>
          <p className="meta">Prices and the voice quota come from the Plans tab.</p>
        </div>
      </div>
      {(dirty || error) && (
        <div className="save">
          <p role={error ? 'alert' : undefined} className={error ? 'error' : undefined}>
            {error ?? 'Unsaved changes'}
          </p>
          <button
            className="btn"
            type="button"
            disabled={busy}
            onClick={() => {
              setCopy(saved);
              setError(null);
            }}
          >
            Discard
          </button>
          <button className="btn pri" type="submit" disabled={!dirty || busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      )}
    </form>
  );
}

function Features({ label, hint, items, onChange }: { label: string; hint?: string; items: string[]; onChange: (items: string[]) => void }) {
  const set = (i: number, v: string) => onChange(items.map((x, j) => (j === i ? v : x)));
  const move = (i: number) => onChange(items.map((x, j) => (j === i - 1 ? items[i]! : j === i ? items[i - 1]! : x)));
  return (
    <div className="field">
      <b>Features</b>
      {hint && <span className="meta">{hint}</span>}
      <ol className="feat">
        {items.map((f, i) => (
          <li key={i}>
            <input className="input" aria-label={`${label} feature ${i + 1}`} maxLength={LIMITS.feature} value={f} onChange={(e) => set(i, e.target.value)} />
            <button className="icon" type="button" aria-label={`Move ${label} feature ${i + 1} up`} disabled={i === 0} onClick={() => move(i)}>
              <UpIcon />
            </button>
            <button className="icon" type="button" aria-label={`Remove ${label} feature ${i + 1}`} disabled={items.length === 1} onClick={() => onChange(items.filter((_, j) => j !== i))}>
              <CloseIcon />
            </button>
          </li>
        ))}
      </ol>
      {items.length < MAX_FEATURES && (
        <button className="btn quiet" type="button" onClick={() => onChange([...items, ''])}>
          Add a feature
        </button>
      )}
    </div>
  );
}
