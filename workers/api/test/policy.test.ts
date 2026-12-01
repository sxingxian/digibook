import { describe, expect, it } from 'vitest';
import { isFresh, parseDomains, signupDecision } from '../src/policy';

const base = { allowedDomains: [] as string[], email: 'a@example.com', hasOpenInvite: false, isOwnerEmail: false };

describe('signupDecision', () => {
  it('follows the mode', () => {
    expect(signupDecision({ ...base, mode: 'open' })).toBe('ok');
    expect(signupDecision({ ...base, mode: 'invite' })).toBe('not_invited');
    expect(signupDecision({ ...base, mode: 'closed' })).toBe('closed');
  });
  it('lets an invite or the owner email through in any mode', () => {
    expect(signupDecision({ ...base, mode: 'closed', hasOpenInvite: true })).toBe('ok');
    expect(signupDecision({ ...base, mode: 'closed', isOwnerEmail: true })).toBe('ok');
  });
  it('limits open sign-up to the allowed domains', () => {
    expect(signupDecision({ ...base, mode: 'open', allowedDomains: ['school.edu'] })).toBe('domain_not_allowed');
    expect(signupDecision({ ...base, mode: 'open', allowedDomains: ['Example.com'] })).toBe('ok');
    // A look-alike subdomain is not the same domain.
    expect(signupDecision({ ...base, mode: 'open', email: 'a@evil-example.com', allowedDomains: ['example.com'] })).toBe('domain_not_allowed');
  });
});

describe('parseDomains', () => {
  it('cleans and validates', () => {
    expect(parseDomains(' Example.com, school.edu  example.com ')).toEqual(['example.com', 'school.edu']);
    expect(parseDomains('')).toEqual([]);
    expect(parseDomains('not a domain')).toBeNull();
    expect(parseDomains('@example.com')).toBeNull();
  });
});

describe('isFresh', () => {
  it('allows 15 minutes', () => {
    const now = Date.now();
    expect(isFresh(new Date(now - 14 * 60_000), now)).toBe(true);
    expect(isFresh(new Date(now - 16 * 60_000), now)).toBe(false);
  });
});
