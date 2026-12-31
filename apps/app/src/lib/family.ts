import { api } from '@digibook/ui';

export interface Member {
  id: string;
  name: string;
  email: string;
  joined: boolean;
  expiresAt: string;
  books: number;
}
export interface Family {
  /** The people this reader has invited. */
  members: Member[];
  /** The family someone else organises. Closed while their Plus is off. */
  member: { id: string; organiser: string; books: number; open: boolean } | null;
  invitations: { id: string; organiser: string; email: string }[];
  max: number;
}
export const getFamily = () => api<Family>('/family');
export const invite = (email: string) => api<{ sent: boolean }>('/family/members', { method: 'POST', body: { email } });
export const accept = (id: string) => api(`/family/members/${id}/accept`, { method: 'POST', body: {} });
/** Takes someone out, takes back an invitation, says no to one, or leaves. */
export const leave = (id: string) => api(`/family/members/${id}`, { method: 'DELETE' });
export const sharedWith = (bookId: string) => api<{ members: string[] }>(`/family/books/${bookId}`).then((r) => r.members);
export const share = (bookId: string, memberId: string, on: boolean) => api(`/family/books/${bookId}/${memberId}`, { method: 'PUT', body: { on } });
