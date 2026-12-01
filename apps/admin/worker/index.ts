/**
 * Worker in front of the admin portal (digibookadmin.midnightpoetry.studio). Cloudflare Access guards the hostname;
 * this Worker checks Access's signed token on every request as well, and refuses everything when Access isn't set up.
 * The verified Access email goes to the API, which only creates an admin session for that same person.
 */
import { appCsp, cacheControl, COMMON_HEADERS, forwardToApi, verifyAccess, withHeaders, type AccessEnv } from '@digibook/edge';

interface Env extends AccessEnv {
  ASSETS: Fetcher;
  API: Fetcher;
}

const HEADERS = {
  ...COMMON_HEADERS,
  'Content-Security-Policy': appCsp({ turnstile: false }),
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), publickey-credentials-get=(self), publickey-credentials-create=(self)',
  'X-Robots-Tag': 'noindex, nofollow',
  'Cache-Control': 'no-store',
};

function page(status: number, title: string, body: string): Response {
  const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0A0B10;color:#ECEBF2;font:16px/1.6 system-ui,sans-serif">
<main style="max-width:420px;padding:24px"><h1 style="font:400 32px Georgia,serif;margin:0 0 8px">${title}</h1><p style="color:#9499AB;margin:0">${body}</p></main>`;
  return new Response(html, { status, headers: { ...HEADERS, 'Content-Type': 'text/html; charset=utf-8' } });
}

export default {
  async fetch(request, env): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === '/robots.txt') return new Response('User-agent: *\nDisallow: /\n', { headers: HEADERS });
    const identity = await verifyAccess(request, env);
    if (!identity) {
      return env.CF_ACCESS_AUD
        ? page(403, 'Sign in through Cloudflare Access', 'This portal is for digibook staff. Open it again and sign in with your work identity.')
        : page(503, 'Admin portal is locked', 'Cloudflare Access is not set up for this portal yet, so it stays closed. See section 5 of docs/DEPLOYMENT.md.');
    }
    if (path === '/api' || path.startsWith('/api/')) {
      return forwardToApi(request, env.API, 'admin', { 'X-Digibook-Access-Email': identity.email });
    }
    const res = await env.ASSETS.fetch(request);
    return withHeaders(res, { ...HEADERS, 'Cache-Control': cacheControl(path) === 'no-cache' ? 'no-store' : cacheControl(path) });
  },
} satisfies ExportedHandler<Env>;
