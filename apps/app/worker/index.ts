/**
 * Worker in front of the reader app (digibookapp.midnightpoetry.studio): /api/* goes to the API Worker through a
 * service binding, everything else is the single-page app with strict security headers.
 */
import { appCsp, cacheControl, COMMON_HEADERS, forwardToApi, NIKO_LINK, nikoLinkHeaders, withHeaders } from '@digibook/edge';

interface Env {
  ASSETS: Fetcher;
  API: Fetcher;
}

export default {
  async fetch(request, env): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === '/api' || path.startsWith('/api/')) return forwardToApi(request, env.API, 'app');
    const res = await env.ASSETS.fetch(request);
    if (path === NIKO_LINK) return withHeaders(res, { ...nikoLinkHeaders(), 'X-Robots-Tag': 'noindex' });
    return withHeaders(res, {
      ...COMMON_HEADERS,
      'Content-Security-Policy': appCsp({ turnstile: true, reader: true }),
      // Passkeys need the WebAuthn API in this page.
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), publickey-credentials-get=(self), publickey-credentials-create=(self)',
      'Cache-Control': cacheControl(path),
      'X-Robots-Tag': 'noindex',
    });
  },
} satisfies ExportedHandler<Env>;
