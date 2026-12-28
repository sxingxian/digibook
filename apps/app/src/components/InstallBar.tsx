import { useState } from 'react';
import { CloseIcon } from '../icons';
import { useInstall } from '../lib/pwa';

const LATER = 'db-install-later';

/** Above the bottom menu on a phone, when the browser is ready to install digibook. Closing it is for good; Settings keeps the choice. */
export function InstallBar() {
  const { state, install } = useInstall();
  const [closed, setClosed] = useState(() => localStorage.getItem(LATER) !== null);
  if (closed || state !== 'prompt') return null;
  return (
    <aside className="getapp" aria-label="Install the app">
      <img src="/icons/icon-192.png" alt="" width="40" height="40" />
      <b>Get the app</b>
      <button className="btn pri" type="button" onClick={() => void install()}>
        Install
      </button>
      <button
        className="icon"
        type="button"
        aria-label="Close"
        onClick={() => {
          localStorage.setItem(LATER, '1');
          setClosed(true);
        }}
      >
        <CloseIcon />
      </button>
    </aside>
  );
}
