import { api, ApiError } from '@digibook/ui';

let confirmWithPasskey: () => Promise<boolean> = async () => false;

/** Set by the App: shows the "Confirm with your passkey" dialog and resolves true once a fresh sign-in happened. */
export function setReauthHandler(fn: () => Promise<boolean>) {
  confirmWithPasskey = fn;
}

/** API call for admin actions. When the server asks for a fresh sign-in, confirm with the passkey and retry once. */
export async function adminApi<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  try {
    return await api<T>(`/admin${path}`, init);
  } catch (err) {
    if (err instanceof ApiError && err.code === 'reauth_required' && (await confirmWithPasskey())) return api<T>(`/admin${path}`, init);
    throw err;
  }
}
