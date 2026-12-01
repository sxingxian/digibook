/**
 * Worker for the admin portal at digibook.midnightpoetry.studio/admin. It has no route of its own: the landing Worker
 * hands it every /admin request through a service binding. Cloudflare Access guards that path; this Worker checks
 * Access's signed token on every request as well, and refuses everything when Access isn't set up. The verified Access
 * email goes to the API, which only creates an admin session for that same person.
 */
import { appCsp, cacheControl, COMMON_HEADERS, forwardToApi, verifyAccess, withHeaders, type AccessEnv } from '@digibook/edge';

interface Env extends AccessEnv {
  ASSETS: Fetcher;
  API: Fetcher;
}

const BASE = '/admin';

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
    const url = new URL(request.url);
    const path = url.pathname;
    if (path !== BASE && !path.startsWith(`${BASE}/`)) return page(404, 'Not found', 'There is nothing at this address.');
    const identity = await verifyAccess(request, env);
    if (!identity) {
      return env.CF_ACCESS_AUD
        ? page(403, 'Sign in through Cloudflare Access', 'This portal is for digibook staff. Open it again and sign in with your work identity.')
        : page(503, 'Admin portal is locked', 'Cloudflare Access is not set up for this portal yet, so it stays closed. See section 5 of docs/DEPLOYMENT.md.');
    }
    if (path === BASE) return Response.redirect(`${url.origin}${BASE}/`, 301);
    if (path.startsWith(`${BASE}/api/`)) {
      return forwardToApi(request, env.API, 'admin', { 'X-Digibook-Access-Email': identity.email });
    }
    // The build sits at the root of ./dist; its URLs carry /admin, so drop it before asking the assets binding.
    const assetPath = path.slice(BASE.length);
    const res = await env.ASSETS.fetch(new Request(new URL(assetPath + url.search, url.origin), request));
    const out = withHeaders(res, { ...HEADERS, 'Cache-Control': cacheControl(assetPath) === 'no-cache' ? 'no-store' : cacheControl(assetPath) });
    const loc = out.headers.get('Location');
    if (loc?.startsWith('/')) out.headers.set('Location', BASE + loc);
    return out;
  },
} satisfies ExportedHandler<Env>;
