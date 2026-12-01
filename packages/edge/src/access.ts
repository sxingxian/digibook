/**
 * Cloudflare Access check for the admin portal. Access sits in front of digibook.midnightpoetry.studio/admin and adds a
 * signed JWT (Cf-Access-Jwt-Assertion) to every request it lets through. We verify that token ourselves, so a request
 * that somehow reaches the Worker without passing Access (for example a misconfigured route) is refused.
 */

export interface AccessEnv {
  /** e.g. "midnightpoetry.cloudflareaccess.com" */
  CF_ACCESS_TEAM_DOMAIN?: string;
  /** The Application Audience (AUD) tag of the Access application. */
  CF_ACCESS_AUD?: string;
}

export interface AccessIdentity {
  email: string;
  sub: string;
}

interface Jwk extends JsonWebKey {
  kid: string;
}

let certCache: { team: string; keys: Jwk[]; at: number } | null = null;

async function accessKeys(team: string): Promise<Jwk[]> {
  if (certCache && certCache.team === team && Date.now() - certCache.at < 10 * 60_000) return certCache.keys;
  const res = await fetch(`https://${team}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error(`access certs ${res.status}`);
  const body = (await res.json()) as { keys: Jwk[] };
  certCache = { team, keys: body.keys, at: Date.now() };
  return body.keys;
}

function b64urlToBytes(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

function decodePart<T>(s: string): T {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(s))) as T;
}

/** True when both Access settings look valid. The admin Worker refuses to serve anything until they are. */
export function accessConfigured(env: AccessEnv): boolean {
  return Boolean(env.CF_ACCESS_TEAM_DOMAIN && /^[a-z0-9-]+\.cloudflareaccess\.com$/.test(env.CF_ACCESS_TEAM_DOMAIN) && env.CF_ACCESS_AUD);
}

/** Returns the Access identity, or null when the token is missing, expired, for another app, or badly signed. */
export async function verifyAccess(request: Request, env: AccessEnv, now = Date.now()): Promise<AccessIdentity | null> {
  if (!accessConfigured(env)) return null;
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [h, p, s] = parts as [string, string, string];
  try {
    const header = decodePart<{ alg: string; kid: string }>(h);
    const payload = decodePart<{ aud: string | string[]; exp: number; nbf?: number; iss: string; email?: string; sub: string }>(p);
    if (header.alg !== 'RS256') return null;
    const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!aud.includes(env.CF_ACCESS_AUD!)) return null;
    if (payload.iss !== `https://${env.CF_ACCESS_TEAM_DOMAIN}`) return null;
    const secs = now / 1000;
    if (payload.exp < secs || (payload.nbf !== undefined && payload.nbf > secs + 60)) return null;
    const jwk = (await accessKeys(env.CF_ACCESS_TEAM_DOMAIN!)).find((k) => k.kid === header.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(s), new TextEncoder().encode(`${h}.${p}`));
    if (!ok || !payload.email) return null;
    return { email: payload.email.toLowerCase(), sub: payload.sub };
  } catch {
    return null;
  }
}
