import { authClient } from '@digibook/ui';
import { useEffect, useState } from 'react';
import type { Me } from '../App';
import { SearchIcon, UploadIcon } from '../icons';
import { link } from '../router';

export function Library({ me }: { me: Me }) {
  const [hasPasskey, setHasPasskey] = useState(true);
  const welcome = new URLSearchParams(location.search).has('welcome');

  useEffect(() => {
    void authClient.passkey.listUserPasskeys().then((r) => setHasPasskey(Boolean(r.data?.length)));
  }, []);

  return (
    <>
      <div className="top">
        <label className="search">
          <SearchIcon />
          <span className="sr">Search your library</span>
          <input type="search" placeholder="Search titles, authors, notes" disabled />
        </label>
      </div>
      <div className="scroll">
        <h1>{welcome ? `Welcome${me.name ? `, ${me.name}` : ''}` : 'Library'}</h1>
        <p className="sub">No books yet</p>
        {!hasPasskey && (
          <div className="banner">
            <div className="tx">
              <p>Add a passkey for faster sign-in</p>
              <span>Next time, sign in with Face ID, Touch ID or your device PIN instead of waiting for an email.</span>
            </div>
            <a className="btn pri" href="/settings" onClick={link}>
              Add a passkey
            </a>
          </div>
        )}
        <div className="empty">
          <UploadIcon />
          <strong>Your shelf is ready</strong>
          <p>Uploading EPUB and PDF books arrives in the next build of digibook. Your account, passkeys and settings are set up now.</p>
        </div>
      </div>
    </>
  );
}
