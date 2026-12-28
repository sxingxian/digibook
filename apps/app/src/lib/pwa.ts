/**
 * Installing digibook as an app, and telling the reader when a new version is ready.
 * Chrome, Edge and Android offer an install prompt we can show from a button; Safari on iPhone and iPad has no prompt,
 * so the reader gets the two steps instead (Share, then Add to Home Screen).
 */
import { useEffect, useState } from 'react';

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: InstallPromptEvent | null = null;
let justInstalled = false; // This tab stays a tab after installing, so standalone() can't tell.
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

const standalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

/** Call once at start-up, before the browser fires its install event. */
export function startPwa(): void {
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // Keep it for our own button instead of the browser's mini bar.
    deferred = e as InstallPromptEvent;
    changed();
  });
  addEventListener('appinstalled', () => {
    deferred = null;
    justInstalled = true;
    changed();
  });
  // The service worker makes the app open offline. Production only: in development it would cache stale code.
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return;
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // A first install also changes the controller; only a replacement means a new version.
    if (hadController) dispatchEvent(new Event('db-app-updated'));
  });
  addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').then(
      (reg) => {
        // Look for a new version when the app comes back to the front, at most once an hour.
        let last = Date.now();
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible' && Date.now() - last > 3_600_000) {
            last = Date.now();
            void reg.update().catch(() => {});
          }
        });
      },
      () => {},
    );
  });
}

export type InstallState = 'installed' | 'prompt' | 'ios' | 'android' | 'unavailable';

function installState(): InstallState {
  if (standalone() || justInstalled) return 'installed';
  if (deferred) return 'prompt';
  const ua = navigator.userAgent;
  const apple = /iPhone|iPad|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
  return apple ? 'ios' : /Android/.test(ua) ? 'android' : 'unavailable';
}

export function useInstall(): { state: InstallState; install: () => Promise<boolean> } {
  const [state, setState] = useState(installState);
  useEffect(() => {
    const on = () => setState(installState());
    listeners.add(on);
    return () => void listeners.delete(on);
  }, []);
  return {
    state,
    async install() {
      if (!deferred) return false;
      const e = deferred;
      deferred = null;
      await e.prompt();
      const { outcome } = await e.userChoice;
      changed();
      return outcome === 'accepted';
    },
  };
}

/** True once a new version of the app has taken over this page; reloading shows it. */
export function useAppUpdated(): boolean {
  const [updated, setUpdated] = useState(false);
  useEffect(() => {
    const on = () => setUpdated(true);
    addEventListener('db-app-updated', on);
    return () => removeEventListener('db-app-updated', on);
  }, []);
  return updated;
}
