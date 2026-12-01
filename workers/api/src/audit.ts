import type { Db } from '@digibook/db';
import { auditEvents } from '@digibook/db';
import type { Env } from './env';

export interface Actor {
  id: string | null;
  role: string | null;
}

/** SHA-256 of salt + IP, so the log can group events by source without keeping the address. */
export async function hashIp(env: Env, ip: string | null): Promise<string | null> {
  if (!ip) return null;
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${env.IP_HASH_SALT}:${ip}`));
  return [...new Uint8Array(buf).slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function audit(
  db: Db,
  env: Env,
  req: Request,
  actor: Actor,
  action: string,
  opts: { targetType?: string; targetId?: string; result?: 'ok' | 'denied' | 'failed'; metadata?: Record<string, unknown> } = {},
): Promise<void> {
  await db.insert(auditEvents).values({
    actorId: actor.id,
    actorRole: actor.role,
    action,
    targetType: opts.targetType ?? null,
    targetId: opts.targetId ?? null,
    result: opts.result ?? 'ok',
    metadata: opts.metadata ?? {},
    ipHash: await hashIp(env, req.headers.get('CF-Connecting-IP')),
    userAgent: req.headers.get('User-Agent')?.slice(0, 300) ?? null,
  });
}
