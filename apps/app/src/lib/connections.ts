import { api } from '@digibook/ui';

/** Other services (Settings, Connections). Keys go to the API once and never come back. */
export interface Connection {
  targetName: string | null;
  status: 'ok' | 'failing';
  message: string | null;
  sentAt: string | null;
}
export interface Connections {
  readwise: Connection | null;
  notion: Connection | null;
  koreader: { username: string; device: string | null; seenAt: string | null } | null;
}
export type Service = 'readwise' | 'notion';
export const getConnections = () => api<Connections>('/connections');
export const connect = (kind: Service, body: { token: string; page?: string }) => api(`/connections/${kind}`, { method: 'PUT', body });
export const disconnect = (kind: Service | 'koreader') => api(`/connections/${kind}`, { method: 'DELETE' });
export const linkKoreader = () => api<{ server: string; username: string; password: string }>('/connections/koreader', { method: 'POST', body: {} });

/** Everything that is waiting, round by round. `onSent` gets how many have gone so far. */
export async function sendAll(kind: Service, onSent: (n: number) => void): Promise<number> {
  let sent = 0;
  for (;;) {
    const r = await api<{ sent: number; left: number }>(`/connections/${kind}/send`, { method: 'POST', body: {} });
    sent += r.sent;
    onSent(sent);
    if (!r.left || !r.sent) return sent;
  }
}
/** Quietly, when the app opens and when a book is closed. The API skips it when the last time was minutes ago. */
export const sendQuietly = () => void api('/connections/auto', { method: 'POST', body: {} }).catch(() => {});

export interface Catalogue {
  id: string;
  name: string;
  url: string;
}
export const listCatalogues = () => api<{ catalogues: Catalogue[] }>('/catalogues').then((r) => r.catalogues);
export const addCatalogue = (body: { name: string; url: string; username: string; password: string }) => api<{ id: string }>('/catalogues', { method: 'POST', body });
export const removeCatalogue = (id: string) => api(`/catalogues/${id}`, { method: 'DELETE' });
export const cataloguePage = (id: string, href = '') => api<{ name: string; url: string; body: string }>(`/catalogues/${id}/page?href=${encodeURIComponent(href)}`);
export const catalogueUrl = (id: string, what: 'cover' | 'file', href: string) => `/api/catalogues/${id}/${what}?href=${encodeURIComponent(href)}`;
