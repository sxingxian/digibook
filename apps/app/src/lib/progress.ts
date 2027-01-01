import { useCallback, useEffect, useRef } from 'react';
import { saveProgress } from './books';

const DEBOUNCE_MS = 10_000;

/**
 * Saves the reading position at most every 10 seconds while reading, and at once when the reader leaves the book or
 * the page is hidden (switching apps, locking the phone), so the next device opens on the same page.
 */
export function useProgressSaver(bookId: string) {
  const pending = useRef<{ locator: string; progress: number; xpointer?: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flush = useCallback(
    (keepalive = false) => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      const p = pending.current;
      pending.current = null;
      if (p) void saveProgress(bookId, p.locator, p.progress, keepalive, p.xpointer);
    },
    [bookId],
  );

  useEffect(() => {
    const hide = () => document.visibilityState === 'hidden' && flush(true);
    const leave = () => flush(true);
    document.addEventListener('visibilitychange', hide);
    addEventListener('pagehide', leave);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      removeEventListener('pagehide', leave);
      flush(true);
    };
  }, [flush]);

  return useCallback(
    (locator: string | undefined, progress: number | undefined, xpointer?: string | null) => {
      if (!locator || progress === undefined || !Number.isFinite(progress)) return;
      pending.current = { locator, progress, xpointer: xpointer?.slice(0, 1000) };
      timer.current ??= setTimeout(() => flush(), DEBOUNCE_MS);
    },
    [flush],
  );
}
