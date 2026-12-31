import { api } from '@digibook/ui';
import { useEffect } from 'react';

/**
 * Time spent reading. Counted while a book is on screen and someone is there (a page turned, a touch, a key in the last
 * few minutes) or it is being read aloud. Kept on this device until the server has it, so reading offline counts too.
 */
const KEY = 'db-reading-time';
const TICK = 15;
const AWAY_MS = 4 * 60_000;
const SEND_MS = 2 * 60_000;

type Waiting = Record<string, number>; // "2026-12-31|<book id>" to seconds
const waiting = (): Waiting => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Waiting;
  } catch {
    return {};
  }
};

/** The reader's own calendar day, as 2026-12-31. */
export const dayOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

let aloud = false;
export const setAloud = (on: boolean) => void (aloud = on);

let sending = false;
/** Sends what has been counted. What fails to arrive stays for the next try. */
export async function sendTime(keepalive = false): Promise<void> {
  const all = Object.entries(waiting()).slice(0, 100);
  if (!all.length || sending || !navigator.onLine) return;
  sending = true;
  try {
    const entries = all.map(([k, seconds]) => ({ day: k.slice(0, 10), bookId: k.slice(11), seconds: Math.min(86400, seconds) }));
    const res = await fetch('/api/reading-time', { method: 'POST', credentials: 'same-origin', keepalive, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entries }) }).catch(() => null);
    if (!res || (!res.ok && res.status !== 400)) return;
    const now = waiting();
    for (const [k, s] of all) if ((now[k] = (now[k] ?? 0) - s) <= 0) delete now[k];
    localStorage.setItem(KEY, JSON.stringify(now));
  } finally {
    sending = false;
  }
}
export const clearTime = () => localStorage.removeItem(KEY);

export function useClock(bookId: string, on: boolean) {
  useEffect(() => {
    if (!on) return;
    let seen = Date.now();
    let sent = Date.now();
    let last = Date.now();
    const here = () => void (seen = Date.now());
    const count = () => {
      const now = Date.now();
      // A phone that slept wakes with one long tick: only a normal one counts.
      const s = Math.min(TICK * 2, Math.round((now - last) / 1000));
      last = now;
      if (s < 1 || !(aloud || (document.visibilityState === 'visible' && now - seen < AWAY_MS))) return;
      const all = waiting();
      const k = `${dayOf(new Date())}|${bookId}`;
      all[k] = (all[k] ?? 0) + s;
      localStorage.setItem(KEY, JSON.stringify(all));
      if (now - sent > SEND_MS) (sent = now), void sendTime();
    };
    const t = setInterval(count, TICK * 1000);
    const hide = () => {
      if (document.visibilityState === 'visible') return void ((last = Date.now()), here());
      void sendTime(true);
    };
    const events = ['pointerdown', 'keydown', 'wheel', 'digibook:page'] as const;
    for (const e of events) addEventListener(e, here, { passive: true, capture: true });
    document.addEventListener('visibilitychange', hide);
    return () => {
      count();
      clearInterval(t);
      for (const e of events) removeEventListener(e, here, { capture: true });
      document.removeEventListener('visibilitychange', hide);
      void sendTime(true);
    };
  }, [bookId, on]);
}

export interface Days {
  days: { day: string; seconds: number }[];
  finished: number;
}
export const getTime = async () => {
  await sendTime().catch(() => {});
  return api<Days>(`/reading-time?year=${new Date().getFullYear()}`);
};
export const bookTime = async (id: string) => {
  await sendTime().catch(() => {});
  return api<{ seconds: number; days: number }>(`/reading-time?book=${id}`);
};

/** A day counts towards a run once a minute has been read. */
const enough = 60;
const before = (day: string) => {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() - 1);
  return dayOf(d);
};
/** Days in a row, up to today, or up to yesterday while today is still young. And the longest run. */
export function runs(days: Days['days'], today: string): { now: number; longest: number } {
  const read = new Set(days.filter((d) => d.seconds >= enough).map((d) => d.day));
  const back = (from: string) => {
    let n = 0;
    for (let d = from; read.has(d); d = before(d)) n++;
    return n;
  };
  const longest = Math.max(0, ...[...read].map(back));
  return { now: back(read.has(today) ? today : before(today)), longest };
}
