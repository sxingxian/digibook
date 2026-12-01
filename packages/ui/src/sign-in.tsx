import { useState, type FormEvent } from 'react';
import { BASE } from './api';
import { authClient, authErrorMessage } from './auth-client';
import { Logo } from './components';
import { Turnstile } from './turnstile';

/**
 * Passkey first, email link as the fallback. Shared by the app and the admin portal so both sign-ins look and behave
 * the same.
 */
export function SignIn(props: {
  title: string;
  lede: string;
  turnstileSiteKey?: string;
  initialEmail?: string;
  onSignedIn: () => void;
  footer?: React.ReactNode;
}) {
  const params = new URLSearchParams(window.location.search);
  const [email, setEmail] = useState(props.initialEmail ?? params.get('email') ?? '');
  const [busy, setBusy] = useState<'passkey' | 'email' | null>(null);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(authErrorMessage(params.get('error')));
  const [token, setToken] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);

  async function passkey() {
    setBusy('passkey');
    setError(null);
    const res = await authClient.signIn.passkey();
    setBusy(null);
    if (res?.error) setError(res.error.message ?? "That passkey didn't work. Try again, or use an email link.");
    else props.onSignedIn();
  }

  async function sendLink(e: FormEvent) {
    e.preventDefault();
    if (props.turnstileSiteKey && !token) return setError('Wait for the security check to finish, then try again.');
    setBusy('email');
    setError(null);
    const res = await authClient.signIn.magicLink(
      { email: email.trim(), callbackURL: `${BASE}/`, errorCallbackURL: `${BASE}/sign-in`, newUserCallbackURL: `${BASE}/?welcome=1` },
      token ? { headers: { 'x-captcha-response': token } } : undefined,
    );
    setBusy(null);
    setToken(null);
    setResetKey((k) => k + 1);
    if (res.error) setError(res.error.status === 429 ? 'Too many links asked for. Wait a few minutes and try again.' : (res.error.message ?? "We couldn't send the link. Try again."));
    else setSent(true);
  }

  return (
    <main className="auth">
      <div className="card">
        <span className="rib" aria-hidden="true" />
        <Logo />
        {sent ? (
          <>
            <h1>Check your email</h1>
            <p className="sub">
              We sent a sign-in link to <b>{email}</b>. It works once and expires in 10 minutes.
            </p>
            <button type="button" className="btn" style={{ marginTop: 20 }} onClick={() => setSent(false)}>
              Use a different email
            </button>
          </>
        ) : (
          <>
            <h1>{props.title}</h1>
            <p className="sub">{props.lede}</p>
            <div style={{ marginTop: 20 }}>
              <button type="button" className="btn pri" onClick={passkey} disabled={busy !== null}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                  <circle cx="9" cy="8" r="4" />
                  <path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5 1.4 0 2.7.4 3.8 1.2M17 11a3 3 0 1 1 0 6 3 3 0 0 1 0-6zm0 6v4m0-2h2" />
                </svg>
                {busy === 'passkey' ? 'Waiting for your passkey…' : 'Sign in with a passkey'}
              </button>
            </div>
            <div className="or">or get a link by email</div>
            <form onSubmit={sendLink} noValidate>
              <div className="field">
                <label htmlFor="email">Email</label>
                <input
                  id="email"
                  className="input"
                  type="email"
                  autoComplete="email webauthn"
                  required
                  maxLength={254}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              {props.turnstileSiteKey && <Turnstile siteKey={props.turnstileSiteKey} onToken={setToken} resetKey={resetKey} />}
              <button type="submit" className="btn" disabled={busy !== null || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())}>
                {busy === 'email' ? 'Sending…' : 'Email me a sign-in link'}
              </button>
            </form>
          </>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {props.footer}
      </div>
    </main>
  );
}
