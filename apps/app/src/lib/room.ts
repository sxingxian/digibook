import { applyTheme, readTheme, type Theme } from '@digibook/ui';
import { useSyncExternalStore } from 'react';
import type { Book } from './books';
import { roomFromHue, roomFromPixels, type Room } from './cover-color';

/**
 * The colours of the app right now. They come from the book being read, and are remembered on this device so
 * public/theme.js can paint them before the app loads. styles.css picks the dark or the light pair.
 */
const HOUSE: Room = ['#141a36', '#e3e8ff', '#d3dbff', '#12172e'];
const PLAIN: Room = ['#0a0b10', '#ecebf2', '#fafaf7', '#14151b'];
const VARS = ['--dg', '--di', '--lg', '--li'];
const ROOM = 'db-room';
const COLORS = 'db-colors';
const OFF = 'db-plain';

const read = <T,>(key: string, fallback: T): T => {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T | null) ?? fallback;
  } catch {
    return fallback;
  }
};

let wanted: string | null = null; // The last book asked for, so a slow cover can't repaint over a newer choice.
const listeners = new Set<() => void>();
const darkDevice = matchMedia('(prefers-color-scheme: dark)');
export const isDark = () => (readTheme() === 'system' ? darkDevice.matches : readTheme() === 'dark');
const active = (): Room => (localStorage.getItem(OFF) ? PLAIN : read(ROOM, HOUSE));

export function paint(): void {
  const room = active();
  VARS.forEach((v, i) => document.documentElement.style.setProperty(v, room[i]!));
  // The phone's status bar takes the ground colour too.
  for (const m of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const dark = readTheme() === 'system' && m.media ? m.media.includes('dark') : isDark();
    m.content = room[dark ? 0 : 2];
  }
  listeners.forEach((l) => l());
}
darkDevice.addEventListener('change', paint);

export function setTheme(t: Theme): void {
  applyTheme(t);
  paint();
}

/** "Colour from cover", saved on the account (readingPrefs.coverColor). */
export function setCoverColor(on: boolean): void {
  if (on) localStorage.removeItem(OFF);
  else localStorage.setItem(OFF, '1');
  paint();
}

export const hueOf = (id: string) => [...id].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 7);

async function colorsOf(book: Pick<Book, 'id' | 'hasCover'>): Promise<Room> {
  if (!book.hasCover) return roomFromHue(hueOf(book.id));
  const known = read<Record<string, Room>>(COLORS, {});
  if (known[book.id]) return known[book.id]!;
  const img = new Image();
  img.src = `/api/books/${book.id}/cover`;
  try {
    await img.decode();
  } catch {
    return roomFromHue(hueOf(book.id)); // Offline without the cover: not remembered, so the real one is used later.
  }
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 48;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, 32, 48);
  const room = roomFromPixels(ctx.getImageData(0, 0, 32, 48).data);
  localStorage.setItem(COLORS, JSON.stringify({ ...read<Record<string, Room>>(COLORS, {}), [book.id]: room }));
  return room;
}

/** Paints the app in this book's colours. */
export async function setRoom(book: Pick<Book, 'id' | 'hasCover'>): Promise<void> {
  wanted = book.id;
  const room = await colorsOf(book);
  if (wanted !== book.id) return;
  localStorage.setItem(ROOM, JSON.stringify(room));
  paint();
}

export function clearRoom(): void {
  wanted = null;
  localStorage.removeItem(ROOM);
  localStorage.removeItem(COLORS);
  paint();
}

const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
/** The ground and ink on screen now, as "ground ink dark|light", for the book page's own styles. */
export function useRoom(): string {
  return useSyncExternalStore(subscribe, () => {
    const [dg, di, lg, li] = active();
    return isDark() ? `${dg} ${di} dark` : `${lg} ${li} light`;
  });
}
