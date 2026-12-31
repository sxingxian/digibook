import { useEffect, useRef } from 'react';

/** Ten seconds of silence. Phones show their player controls only while a page plays sound, and device voices don't count as sound. */
function silence(): string {
  const rate = 8000;
  const n = rate * 10;
  const b = new Uint8Array(44 + n).fill(128, 44);
  const v = new DataView(b.buffer);
  const word = (at: number, s: string) => b.set(new TextEncoder().encode(s), at);
  word(0, 'RIFF');
  v.setUint32(4, 36 + n, true);
  word(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate, true);
  v.setUint16(32, 1, true);
  v.setUint16(34, 8, true);
  word(36, 'data');
  v.setUint32(40, n, true);
  return URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
}

interface Player {
  title: string;
  artist: string;
  cover: string | null;
  playing: boolean;
  /** The voice makes no sound of its own that the phone can see. */
  quiet: boolean;
  play: () => void;
  pause: () => void;
  skip: (by: number) => void;
  /** For real sound: where it is, in seconds, and how to go somewhere else. */
  time?: { at: number; length: number; rate: number; to: (at: number) => void };
}

/** Play, pause and skip from the lock screen, headphones and media keys, while the listening bar is open. */
export function useLockScreen(p: Player) {
  const now = useRef(p);
  now.current = p;
  useEffect(() => {
    const m = navigator.mediaSession;
    if (!m) return;
    const on: [MediaSessionAction, (d?: MediaSessionActionDetails) => void][] = [
      ['play', () => now.current.play()],
      ['pause', () => now.current.pause()],
      ['previoustrack', () => now.current.skip(-1)],
      ['nexttrack', () => now.current.skip(1)],
    ];
    if (now.current.time) {
      const by = (n: number) => now.current.time!.to(now.current.time!.at + n);
      on.push(['seekbackward', () => by(-15)], ['seekforward', () => by(30)], ['seekto', (d?: MediaSessionActionDetails) => d?.seekTime !== undefined && now.current.time!.to(d.seekTime)]);
    }
    const set = (a: MediaSessionAction, f: (() => void) | null) => {
      try {
        m.setActionHandler(a, f);
      } catch {
        /* this browser doesn't know the action */
      }
    };
    for (const [a, f] of on) set(a, f);
    return () => {
      for (const [a] of on) set(a, null);
      m.metadata = null;
      m.playbackState = 'none';
    };
  }, []);
  useEffect(() => {
    if (!navigator.mediaSession) return;
    navigator.mediaSession.metadata = new MediaMetadata({ title: p.title, artist: p.artist, artwork: p.cover ? [{ src: p.cover }] : [] });
  }, [p.title, p.artist, p.cover]);
  useEffect(() => {
    if (navigator.mediaSession) navigator.mediaSession.playbackState = p.playing ? 'playing' : 'paused';
  }, [p.playing]);
  const t = p.time;
  const second = t && Math.floor(t.at / 5); // The phone counts on by itself.
  useEffect(() => {
    if (!t || !(t.length > 0)) return;
    navigator.mediaSession?.setPositionState?.({ duration: t.length, position: Math.min(t.length, Math.max(0, t.at)), playbackRate: t.rate });
  }, [second, t?.length, t?.rate, p.playing]);
  useEffect(() => {
    if (!p.playing || !p.quiet || !navigator.mediaSession) return;
    const url = silence();
    const a = new Audio(url);
    a.loop = true;
    void a.play().catch(() => {});
    return () => {
      a.pause();
      URL.revokeObjectURL(url);
    };
  }, [p.playing, p.quiet]);
}

/** Keeps the screen on while `on`. The browser lets go when the page is hidden, so it is asked for again on return. */
export function useAwake(on: boolean) {
  useEffect(() => {
    if (!on || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let done = false;
    const ask = () => {
      if (document.visibilityState !== 'visible') return;
      navigator.wakeLock.request('screen').then(
        (l) => (done ? void l.release() : (lock = l)),
        () => {}, // Low battery: the phone says no.
      );
    };
    ask();
    document.addEventListener('visibilitychange', ask);
    return () => {
      done = true;
      document.removeEventListener('visibilitychange', ask);
      void lock?.release();
    };
  }, [on]);
}
