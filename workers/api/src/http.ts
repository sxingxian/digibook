import type { Db } from '@digibook/db';
import { HTTPException } from 'hono/http-exception';
import type { Auth } from './auth';
import type { Env, Surface } from './env';

export interface SessionInfo {
  user: { id: string; email: string; name: string; role: string; theme: string; banned: boolean };
  session: { id: string; createdAt: Date; surface: string };
}

export interface Vars {
  surface: Surface;
  db: Db;
  auth: Auth | null;
  accessEmail: string | null;
  me: SessionInfo | null;
}

export type AppEnv = { Bindings: Env; Variables: Vars };

/** A JSON error the front ends show as is. `code` is stable; `message` is for people. */
export function fail(status: 400 | 401 | 403 | 404 | 409 | 410 | 429 | 503, code: string, message: string): never {
  throw new HTTPException(status, { res: Response.json({ error: code, message }, { status }) });
}
