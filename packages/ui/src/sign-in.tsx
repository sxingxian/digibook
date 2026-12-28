import { useEffect, useRef, useState, type FormEvent } from 'react';
import { BASE } from './api';
import { authClient, codeErrorMessage } from './auth-client';
import { Logo, Working } from './components';
import { Turnstile } from './turnstile';

const CODE_LENGTH = 6;
const TRIES = 3;
const RESEND_AFTER = 30;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * Email, then a 6-digit code on the same card; a passkey as the quicker second choice. Shared by the app and the admin
 * portal so both sign-ins look and behave the same.
 */
export function SignIn(props: {
  title: React.ReactNode;
  lede: string;
  turnstileSiteKey?: string;
  initialEmail?: string;
  onSignedIn: () => void;
  footer?: React.ReactNode;
}) {
  const params = new URLSearchParams(window.location.search);
  const [email, setEmail] = useState(props.initialEmail ?? params.get('email') ?? '');
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'passkey' | 'send' | 'verify' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [wrong, setWrong] = useState(0);
  const [locked, setLocked] = useState(false);
  const [shake, setShake] = useState(false);
  const [wait, setWait] = useState(0);
  const [token, setToken] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const codeInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  // Keep the code field ready to type into, also after a wrong code or a new one (it is disabled while checking).
  useEffect(() => {
    if (step === 'code' && busy === null && !locked) codeInput.current?.focus();
  }, [step, busy, locked]);

  async function passkey() {
    setBusy('passkey');
    setError(null);
    const res = await authClient.signIn.passkey();
    setBusy(null);
    if (res?.error) setError(res.error.message ?? "That passkey didn't work. Try again, or use a code.");
    else props.onSignedIn();
  }

  async function sendCode(again: boolean) {
    if (props.turnstileSiteKey && !token) return setError('Wait for the security check to finish, then try again.');
    setBusy('send');
    setError(null);
    setNotice(null);
    const res = await authClient.emailOtp.sendVerificationOtp(
      { email: email.trim(), type: 'sign-in' },
      token ? { headers: { 'x-captcha-response': token } } : undefined,
    );
    setBusy(null);
    setToken(null);
    setResetKey((k) => k + 1);
    if (res.error) {
      return setError(
        res.error.status === 429
          ? 'Too many codes asked for. Wait a few minutes and try again.'
          : (res.error.message ?? "We couldn't send the code. Try again."),
      );
    }
    setCode('');
    setWrong(0);
    setLocked(false);
    setWait(RESEND_AFTER);
    setStep('code');
    if (again) {
      setNotice('New code sent. The old one no longer works.');
    }
  }

  async function verify(value: string) {
    if (value.length !== CODE_LENGTH || busy) return;
    setBusy('verify');
    setError(null);
    setNotice(null);
    const res = await authClient.signIn.emailOtp({ email: email.trim(), otp: value });
    setBusy(null);
    if (!res.error) {
      // A brand new account lands on the welcome view of the library.
      const created = new Date(res.data.user.createdAt).getTime();
      if (Date.now() - created < 2 * 60_000) {
        history.replaceState(null, '', `${BASE}/?welcome=1`);
        dispatchEvent(new PopStateEvent('popstate'));
      }
      return props.onSignedIn();
    }
    setCode('');
    setShake(true);
    if (res.error.code === 'INVALID_OTP') {
      const n = wrong + 1;
      setWrong(n);
      if (n >= TRIES) {
        setLocked(true);
        setError(codeErrorMessage({ code: 'TOO_MANY_ATTEMPTS' }));
      } else {
        setError(`That code is not right. ${TRIES - n} ${TRIES - n === 1 ? 'try' : 'tries'} left.`);
      }
      return;
    }
    if (res.error.code === 'TOO_MANY_ATTEMPTS' || res.error.code === 'OTP_EXPIRED') setLocked(true);
    setError(codeErrorMessage(res.error));
  }

  function onCode(raw: string) {
    const v = raw.replace(/\D/g, '').slice(0, CODE_LENGTH);
    setCode(v);
    setShake(false);
    if (v.length === CODE_LENGTH) void verify(v);
  }

  function back() {
    setStep('email');
    setError(null);
    setNotice(null);
    setCode('');
  }

  const cur = Math.min(code.length, CODE_LENGTH - 1);
  const slot = (i: number) => (
    <span key={i} className={`slot${i === cur ? ' cur' : ''}`}>
      {code[i] ?? ''}
    </span>
  );
  const otpClass = ['otp', shake && 'shake', error && !code && 'bad'].filter(Boolean).join(' ');

  return (
    <main className="auth">
      <div className="card">
        <span className="rib" aria-hidden="true" />
        <Logo />
        {step === 'code' ? (
          <>
            <h1>Check your email</h1>
            <p className="sub">
              We sent a 6-digit code to <b>{email.trim()}</b>. It expires in 10 minutes.
            </p>
            <form
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                void verify(code);
              }}
              noValidate
            >
              <div className={otpClass} onAnimationEnd={() => setShake(false)}>
                <input
                  ref={codeInput}
                  id="code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]*"
                  maxLength={CODE_LENGTH}
                  aria-label="6-digit code"
                  aria-describedby="code-msg"
                  value={code}
                  disabled={locked || busy === 'verify'}
                  onChange={(e) => onCode(e.target.value)}
                />
                <div className="slots" aria-hidden="true">
                  {[0, 1, 2].map(slot)}
                  <span className="dash" />
                  {[3, 4, 5].map(slot)}
                </div>
              </div>
              <button
                type="submit"
                className="btn pri"
                disabled={locked || busy !== null || code.length !== CODE_LENGTH}
              >
                <Working on={busy === 'verify'} label="Checking">
                  Sign in
                </Working>
              </button>
            </form>
            <div id="code-msg" aria-live="polite">
              {error && (
                <p className="error" role="alert">
                  {error}
                </p>
              )}
              {notice && <p className="ok-note">{notice}</p>}
            </div>
            {props.turnstileSiteKey && wait <= 0 && (
              <Turnstile siteKey={props.turnstileSiteKey} onToken={setToken} resetKey={resetKey} />
            )}
            <div className="auth-links">
              <button
                type="button"
                className="link"
                onClick={() => void sendCode(true)}
                disabled={wait > 0 || busy !== null}
              >
                {wait > 0
                  ? `Send a new code in 0:${String(wait).padStart(2, '0')}`
                  : busy === 'send'
                    ? 'Sending a new code'
                    : 'Send a new code'}
              </button>
              <button type="button" className="link" onClick={back}>
                Use a different email
              </button>
            </div>
            <p className="meta" style={{ marginTop: 14 }}>
              Can't find it? Check spam or promotions.
            </p>
          </>
        ) : (
          <>
            <h1>{props.title}</h1>
            <p className="sub">{props.lede}</p>
            <form
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                if (!EMAIL_RE.test(email.trim())) return setError('Enter a full email address, like you@example.com.');
                void sendCode(false);
              }}
              noValidate
            >
              <div className="field">
                <label htmlFor="email">Email</label>
                <input
                  id="email"
                  className="input"
                  type="email"
                  inputMode="email"
                  autoComplete="email webauthn"
                  required
                  maxLength={254}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              {props.turnstileSiteKey && (
                <Turnstile siteKey={props.turnstileSiteKey} onToken={setToken} resetKey={resetKey} />
              )}
              <button type="submit" className="btn pri" disabled={busy !== null}>
                <Working on={busy === 'send'} label="Sending code">
                  Send code
                </Working>
              </button>
            </form>
            <div className="or">or</div>
            <button type="button" className="btn" onClick={passkey} disabled={busy !== null}>
              <Working on={busy === 'passkey'} label="Waiting for your passkey">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                  <circle cx="9" cy="8" r="4" />
                  <path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5 1.4 0 2.7.4 3.8 1.2M17 11a3 3 0 1 1 0 6 3 3 0 0 1 0-6zm0 6v4m0-2h2" />
                </svg>
                Use a passkey
              </Working>
            </button>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
          </>
        )}
        {props.footer}
      </div>
    </main>
  );
}
