import type { Book } from './books';

/** Words and measurements for the moments the app makes someone wait. */

const UNITS: [string, number][] = [
  ['GB', 1e9],
  ['MB', 1e6],
  ['KB', 1e3],
];

/** "5.2 of 12.4 MB": both in the unit of the whole, so the first number counts up steadily. */
export function ofBytes(fraction: number, total: number): string {
  const [unit, size] = UNITS.find(([, n]) => total >= n) ?? ['B', 1];
  const digits = size === 1 || total / size >= 100 ? 0 : 1;
  return `${((fraction * total) / size).toFixed(digits)} of ${(total / size).toFixed(digits)} ${unit}`;
}

/** How long a slow download still needs, or null while it is quick or too early to say. */
export function timeLeft(elapsedMs: number, fraction: number): string | null {
  if (elapsedMs < 4000 || fraction <= 0 || fraction >= 1) return null;
  const s = (elapsedMs / 1000 / fraction) * (1 - fraction);
  if (s < 20) return null;
  if (s < 90) return 'about a minute left';
  if (s < 3600) return `about ${Math.round(s / 60)} minutes left`;
  return 'more than an hour left';
}

/** The first sentence of an error, and what follows it. */
export function headline(message: string): [string, string] {
  const end = message.search(/\.\s/);
  return end < 0 ? [message, ''] : [message.slice(0, end + 1), message.slice(end + 1).trim()];
}

/**
 * Where a book's cover was on screen when it was tapped, so it can travel from there to the opening screen instead of
 * jumping. Used once, straight after the tap.
 */
let tapped: { id: string; rect: DOMRect; at: number } | null = null;
export function noteCover(id: Book['id']): void {
  const on = [...document.querySelectorAll<HTMLElement>(`[data-cover="${CSS.escape(id)}"]`)]
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.bottom > 0 && r.top < innerHeight)
    .sort((a, b) => b.width - a.width)[0];
  tapped = on ? { id, rect: on, at: Date.now() } : null;
}
export function takeCover(id: Book['id']): DOMRect | null {
  const t = tapped;
  tapped = null;
  return t && t.id === id && Date.now() - t.at < 1000 ? t.rect : null;
}
