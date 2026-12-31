import { api } from '@digibook/ui';
import { useEffect, useMemo, useState } from 'react';
import type { Me } from '../App';
import { Ribbon } from '../components/Bits';
import { Switch } from '../components/TextPanel';
import { Lines } from '../components/Waiting';
import { BackIcon, ForwardIcon } from '../icons';
import { clearTime, dayOf, getTime, runs, type Days } from '../lib/clock';
import { link } from '../router';
import { inARow, minutes } from './Reading';

const shift = (d: Date, days: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);
const long = (d: Date) => d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });

/** Time spent reading: this week, a month at a time, and the year. */
export function Habits({ me, onChanged }: { me: Me; onChanged: (m: Me) => void }) {
  const [data, setData] = useState<Days | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const load = () => (setError(null), void getTime().then(setData, (e: Error) => setError(e.message)));
  useEffect(load, []);

  const today = new Date();
  const by = useMemo(() => new Map(data?.days.map((d) => [d.day, d.seconds])), [data]);
  const minutesOn = (d: Date) => Math.round((by.get(dayOf(d)) ?? 0) / 60);
  const run = runs(data?.days ?? [], dayOf(today));
  const week = Array.from({ length: 7 }, (_, i) => shift(today, i - 6));
  const weekTotal = week.reduce((n, d) => n + minutesOn(d), 0);
  const top = Math.max(30, ...week.map(minutesOn));
  const year = data?.days.filter((d) => d.day.startsWith(String(today.getFullYear()))).reduce((n, d) => n + d.seconds, 0) ?? 0;

  const counting = me.readingPrefs.clock !== false;
  const setCounting = (clock: boolean) => {
    const readingPrefs = { ...me.readingPrefs, clock };
    onChanged({ ...me, readingPrefs });
    void api('/me', { method: 'PATCH', body: { readingPrefs } }).catch(() => {});
  };
  const forget = () => {
    clearTime();
    void api('/reading-time', { method: 'DELETE' }).then(() => (setSure(false), load()), (e: Error) => setError(e.message));
  };

  return (
    <main className="scroll habits">
      <div className="backline">
        <a className="icon" href="/" onClick={link} aria-label="Back to Reading">
          <BackIcon />
        </a>
        <h1 className="sr">Your reading</h1>
      </div>
      {error && (
        <div className="again">
          <p className="error">{error}</p>
          <button className="btn line" type="button" onClick={load}>
            Try again
          </button>
        </div>
      )}
      {!data && !error && <Lines n={5} label="Loading your reading" />}
      {data && (
        <>
          <p className="passage">
            {run.now > 0 ? (
              <>
                {inARow(run.now)} <Ribbon /> and {minutes(weekTotal)} this week.
              </>
            ) : weekTotal > 0 ? (
              <>
                {minutes(weekTotal)} <Ribbon /> this week.
              </>
            ) : (
              <>
                Open a book <Ribbon /> and your days show up here.
              </>
            )}
          </p>
          <div className="two">
            <section aria-label="The last seven days">
              <ol className="week">
                {week.map((d, i) => {
                  const m = minutesOn(d);
                  return (
                    <li key={i} data-today={i === 6 || undefined}>
                      <span className="n" aria-hidden="true">
                        {m || ''}
                      </span>
                      <i style={{ height: `${Math.max(2, (m / top) * 100)}%` }} aria-hidden="true" />
                      <span aria-hidden="true">{d.toLocaleDateString(undefined, { weekday: 'short' })}</span>
                      <span className="sr">
                        {long(d)}: {m ? minutes(m) : 'nothing'}
                      </span>
                    </li>
                  );
                })}
              </ol>
              <dl className="sums">
                <div>
                  <dd>{data.finished}</dd>
                  <dt>finished this year</dt>
                </div>
                <div>
                  <dd>{year ? minutes(year / 60) : '0 min'}</dd>
                  <dt>read this year</dt>
                </div>
                <div>
                  <dd>{run.longest}</dd>
                  <dt>most days in a row</dt>
                </div>
              </dl>
            </section>
            <Month by={by} today={today} />
          </div>
          <section className="keep">
            <Switch label="Count reading time" hint="Only the day, the book and the minutes are kept, and only you can see them" on={counting} onFlip={() => setCounting(!counting)} />
            {data.days.length > 0 &&
              (sure ? (
                <div className="book-actions">
                  <button className="btn danger" type="button" onClick={forget}>
                    Delete all reading time
                  </button>
                  <button className="btn line" type="button" onClick={() => setSure(false)}>
                    Keep it
                  </button>
                </div>
              ) : (
                <button className="btn line" type="button" onClick={() => setSure(true)}>
                  Delete this history
                </button>
              ))}
          </section>
        </>
      )}
    </main>
  );
}

/** Monday or Sunday first, as the reader's language has it. */
function firstWeekday(): number {
  const l = new Intl.Locale(navigator.language) as Intl.Locale & { getWeekInfo?(): { firstDay: number }; weekInfo?: { firstDay: number } };
  return ((l.getWeekInfo?.() ?? l.weekInfo)?.firstDay ?? 1) % 7;
}

function Month({ by, today }: { by: Map<string, number>; today: Date }) {
  const [back, setBack] = useState(0);
  const first = new Date(today.getFullYear(), today.getMonth() - back, 1);
  const n = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const lead = (first.getDay() - firstWeekday() + 7) % 7;
  const name = first.toLocaleDateString(undefined, first.getFullYear() === today.getFullYear() ? { month: 'long' } : { month: 'long', year: 'numeric' });
  // Four shades: none, a little, half an hour, an hour.
  const shade = (s: number) => (s < 60 ? 0 : s < 1200 ? 1 : s < 3000 ? 2 : 3);
  return (
    <section aria-label={name}>
      <div className="mhead">
        <h2 aria-live="polite">{name}</h2>
        <button className="icon" type="button" aria-label="The month before" disabled={back >= 12} onClick={() => setBack(back + 1)}>
          <BackIcon />
        </button>
        <button className="icon" type="button" aria-label="The month after" disabled={back === 0} onClick={() => setBack(back - 1)}>
          <ForwardIcon />
        </button>
      </div>
      <ol className="month">
        {Array.from({ length: n }, (_, i) => {
          const d = new Date(first.getFullYear(), first.getMonth(), i + 1);
          const s = by.get(dayOf(d)) ?? 0;
          const m = s >= 60 ? minutes(s / 60) : 'nothing';
          return (
            <li key={i} data-s={d > today ? 'later' : shade(s)} title={d > today ? undefined : m} style={i === 0 ? { gridColumnStart: lead + 1 } : undefined}>
              <span aria-hidden="true">{i + 1}</span>
              <span className="sr">
                {long(d)}
                {d > today ? '' : `: ${m}`}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
