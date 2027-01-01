import { api, apiBytes, ApiError } from '@digibook/ui';

let confirmWithPasskey: () => Promise<boolean> = async () => false;

/** Set by the App: shows the "Confirm with your passkey" dialog and resolves true once a fresh sign-in happened. */
export function setReauthHandler(fn: () => Promise<boolean>) {
  confirmWithPasskey = fn;
}

type Init = { method?: string; body?: unknown };
/** When the server asks for a fresh sign-in, confirm with the passkey and retry once. */
async function confirmed<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (err) {
    if (err instanceof ApiError && err.code === 'reauth_required' && (await confirmWithPasskey())) return call();
    throw err;
  }
}

/** API call for admin actions. */
export const adminApi = <T,>(path: string, init: Init = {}) => confirmed(() => api<T>(`/admin${path}`, init));
export const adminBytes = (path: string, init: Init = {}) => confirmed(() => apiBytes(`/admin${path}`, init));
