/** Errors from our API carry a stable code and a message written for people. */
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Where this site lives: '' for the app, '/admin' for the admin portal. */
export const BASE = import.meta.env.BASE_URL.replace(/\/$/, '');

async function call(path: string, init: { method?: string; body?: unknown }): Promise<Response> {
  try {
    return await fetch(`${BASE}/api${path}`, {
      method: init.method ?? 'GET',
      headers: init.body === undefined ? { Accept: 'application/json' } : { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError(0, 'offline', "You're offline. Check your connection and try again.");
  }
}
async function refuse(res: Response): Promise<never> {
  const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  throw new ApiError(res.status, data.error ?? 'error', data.message ?? 'Something went wrong. Try again in a moment.');
}

/** Same-origin JSON call to this site's API (/api, or /admin/api on the admin portal). The session cookie goes along automatically. */
export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await call(path, init);
  if (!res.ok) return refuse(res);
  return (await res.json().catch(() => ({}))) as T;
}

/** The same call for an answer that is a file, such as sound. */
export async function apiBytes(path: string, init: { method?: string; body?: unknown } = {}): Promise<ArrayBuffer> {
  const res = await call(path, init);
  return res.ok ? res.arrayBuffer() : refuse(res);
}
