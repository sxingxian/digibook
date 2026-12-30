import { afterEach, describe, expect, it, vi } from 'vitest';
import { appCsp, forwardToApi, landingCsp, nikoLinkHeaders, verifyAccess } from '../src';

const TEAM = 'example.cloudflareaccess.com';
const AUD = 'aud-123';
const env = { CF_ACCESS_TEAM_DOMAIN: TEAM, CF_ACCESS_AUD: AUD };

const b64url = (b: Uint8Array | string) =>
  Buffer.from(typeof b === 'string' ? b : b).toString('base64url');

async function setup() {
  const pair = (await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k1' };
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ keys: [jwk] }))));
  return async (payload: object, kid = 'k1') => {
    const h = b64url(JSON.stringify({ alg: 'RS256', kid }));
    const p = b64url(JSON.stringify(payload));
    const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(`${h}.${p}`));
    return `${h}.${p}.${b64url(new Uint8Array(sig))}`;
  };
}

const req = (token?: string) => new Request('https://digibook.example/admin/', token ? { headers: { 'Cf-Access-Jwt-Assertion': token } } : {});
const good = () => ({ aud: [AUD], iss: `https://${TEAM}`, exp: Date.now() / 1000 + 600, email: 'Owner@Example.com', sub: 'u1' });

afterEach(() => vi.unstubAllGlobals());

describe('verifyAccess', () => {
  it('accepts a valid token and lower-cases the email', async () => {
    const sign = await setup();
    expect(await verifyAccess(req(await sign(good())), env)).toEqual({ email: 'owner@example.com', sub: 'u1' });
  });
  it('refuses missing, expired, wrong-audience, wrong-issuer and unknown-key tokens', async () => {
    const sign = await setup();
    expect(await verifyAccess(req(), env)).toBeNull();
    expect(await verifyAccess(req(await sign({ ...good(), exp: 1 })), env)).toBeNull();
    expect(await verifyAccess(req(await sign({ ...good(), aud: ['other'] })), env)).toBeNull();
    expect(await verifyAccess(req(await sign({ ...good(), iss: 'https://evil.cloudflareaccess.com' })), env)).toBeNull();
    expect(await verifyAccess(req(await sign(good(), 'k2')), env)).toBeNull();
  });
  it('refuses a tampered payload', async () => {
    const sign = await setup();
    const [h, , s] = (await sign(good())).split('.');
    const forged = b64url(JSON.stringify({ ...good(), email: 'attacker@example.com' }));
    expect(await verifyAccess(req(`${h}.${forged}.${s}`), env)).toBeNull();
  });
  it('fails closed when Access is not configured', async () => {
    const sign = await setup();
    expect(await verifyAccess(req(await sign(good())), {})).toBeNull();
  });
});

describe('policies', () => {
  it('never allow inline scripts or third-party script hosts', () => {
    for (const csp of [landingCsp(), appCsp({ turnstile: false })]) {
      expect(csp).toContain("script-src 'self';");
      expect(csp).not.toContain("'unsafe-eval'");
      expect(csp).toContain("frame-ancestors 'none'");
    }
    expect(appCsp({ turnstile: true })).toContain('script-src \'self\' https://challenges.cloudflare.com');
  });

  it('lets the reader show book frames from blob: URLs but never run their scripts', () => {
    const csp = appCsp({ turnstile: true, reader: true });
    expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval' https://challenges.cloudflare.com;");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(csp).toContain('frame-src https://challenges.cloudflare.com blob:');
    expect(csp).not.toMatch(/script-src[^;]*blob:/);
    expect(appCsp({ turnstile: false })).toContain("frame-src 'none'");
  });
});

describe('forwardToApi', () => {
  it('drops surface headers sent by the browser and sets its own', async () => {
    let seen: Headers | undefined;
    const api = { fetch: async (r: Request) => ((seen = r.headers), new Response('ok')) } as unknown as Fetcher;
    const res = await forwardToApi(new Request('https://x/api/me', { headers: { 'X-Digibook-Surface': 'admin', 'X-Digibook-Access-Email': 'a@b.c' } }), api, 'app');
    expect(seen?.get('X-Digibook-Surface')).toBe('app');
    expect(seen?.get('X-Digibook-Access-Email')).toBeNull();
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });
});

describe('the page Superior Niko shows to link this app', () => {
  it('may be framed by Superior Niko alone, and can do less than the app', () => {
    const h = nikoLinkHeaders();
    expect(h['Content-Security-Policy']).toMatch(/^default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'[^;]*; frame-ancestors https:\/\/app\.midnightpoetry\.studio;/);
    expect(h['X-Frame-Options']).toBeUndefined();
    // Without these two its frame stays empty.
    expect(h['Cross-Origin-Embedder-Policy']).toBe('require-corp');
    expect(h['Cross-Origin-Resource-Policy']).toBe('same-site');
    expect(h['X-Content-Type-Options']).toBe('nosniff');
    expect(appCsp({ turnstile: true, reader: true })).toContain("frame-ancestors 'none'");
  });
});
