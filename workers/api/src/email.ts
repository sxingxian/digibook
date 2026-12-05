import type { Env } from './env';

/** Sends one email through Resend. The API key is send-only. */
export async function sendEmail(env: Env, msg: { to: string; subject: string; text: string; html: string }): Promise<void> {
  if (!env.RESEND_API_KEY) {
    // Local development only (never on an https deployment): print the email instead of sending it.
    if (env.APP_URL.startsWith('http://localhost')) return console.log(`[dev email] to ${msg.to}: ${msg.subject}\n${msg.text}`);
    throw new Error('email_not_configured');
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.EMAIL_FROM, to: [msg.to], subject: msg.subject, text: msg.text, html: msg.html }),
  });
  if (!res.ok) throw new Error(`resend_${res.status}`);
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Plain, branded email body: one sentence, one button, one fallback link. */
export function linkEmail(opts: { heading: string; body: string; button: string; url: string; footer: string }) {
  const html = `<!doctype html><html><body style="margin:0;background:#FAFAF7;font:15px/1.6 -apple-system,Segoe UI,Inter,sans-serif;color:#14151B">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:40px 16px">
<table role="presentation" width="100%" style="max-width:440px;background:#fff;border:1px solid #E4E2DA;border-radius:16px" cellpadding="0" cellspacing="0"><tr><td style="padding:32px">
<p style="margin:0 0 24px;font:22px Georgia,serif"><span style="display:inline-block;width:10px;height:14px;background:#FF5533;margin-right:8px"></span>digibook</p>
<h1 style="margin:0 0 8px;font:400 26px/1.2 Georgia,serif">${esc(opts.heading)}</h1>
<p style="margin:0 0 24px;color:#5F6170">${esc(opts.body)}</p>
<a href="${esc(opts.url)}" style="display:inline-block;background:#FF5533;color:#fff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:999px">${esc(opts.button)}</a>
<p style="margin:24px 0 0;font-size:13px;color:#5F6170">Or paste this address into your browser:<br><span style="word-break:break-all">${esc(opts.url)}</span></p>
<p style="margin:24px 0 0;font-size:13px;color:#5F6170">${esc(opts.footer)}</p>
</td></tr></table></td></tr></table></body></html>`;
  const text = `${opts.heading}\n\n${opts.body}\n\n${opts.url}\n\n${opts.footer}`;
  return { html, text };
}

/** Sign-in code email: the code large and spaced 3 + 3, nothing to click. */
export function codeEmail(opts: { heading: string; code: string; footer: string }) {
  const shown = `${opts.code.slice(0, 3)} ${opts.code.slice(3)}`;
  const html = `<!doctype html><html><body style="margin:0;background:#FAFAF7;font:15px/1.6 -apple-system,Segoe UI,Inter,sans-serif;color:#14151B">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:40px 16px">
<table role="presentation" width="100%" style="max-width:440px;background:#fff;border:1px solid #E4E2DA;border-radius:16px" cellpadding="0" cellspacing="0"><tr><td style="padding:32px">
<p style="margin:0 0 24px;font:22px Georgia,serif"><span style="display:inline-block;width:10px;height:14px;background:#FF5533;margin-right:8px"></span>digibook</p>
<h1 style="margin:0 0 8px;font:400 26px/1.2 Georgia,serif">${esc(opts.heading)}</h1>
<p style="margin:0 0 16px;color:#5F6170">Enter this code on the sign-in screen.</p>
<p style="margin:0 0 16px;font:600 34px/1.2 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:6px">${esc(shown)}</p>
<p style="margin:0;font-size:13px;color:#5F6170">It works once and expires in 10 minutes.</p>
<p style="margin:24px 0 0;font-size:13px;color:#5F6170">${esc(opts.footer)}</p>
</td></tr></table></td></tr></table></body></html>`;
  const text = `${opts.heading}\n\nEnter this code on the sign-in screen: ${opts.code}\n\nIt works once and expires in 10 minutes.\n\n${opts.footer}`;
  return { html, text };
}
