import { describe, expect, it } from 'vitest';
import { GRACE_MS, subscriptionActive } from '../src/plan';
import { notesMarkdown } from '../src/routes/library';
import { formEncode, verifyWebhook } from '../src/stripe';

async function sign(body: string, secret: string, t: number) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${body}`)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `t=${t},v1=${sig}`;
}

describe('verifyWebhook', () => {
  const now = 1_800_000_000_000;
  const t = now / 1000;
  it('accepts a fresh signature and refuses tampering, wrong secrets and old timestamps', async () => {
    expect(await verifyWebhook('whsec', await sign('{"a":1}', 'whsec', t), '{"a":1}', now)).toBe(true);
    expect(await verifyWebhook('whsec', await sign('{"a":1}', 'whsec', t), '{"a":2}', now)).toBe(false);
    expect(await verifyWebhook('whsec', await sign('{"a":1}', 'other', t), '{"a":1}', now)).toBe(false);
    expect(await verifyWebhook('whsec', await sign('{"a":1}', 'whsec', t - 301), '{"a":1}', now)).toBe(false);
    expect(await verifyWebhook('whsec', null, '{}', now)).toBe(false);
    expect(await verifyWebhook('whsec', 'garbage', '{}', now)).toBe(false);
  });
});

describe('formEncode', () => {
  it("uses Stripe's bracket form for nested values", () => {
    const s = formEncode({ mode: 'subscription', line_items: [{ price: 'p', quantity: 1 }], metadata: { user_id: 'u' }, skip: undefined }).toString();
    expect(decodeURIComponent(s)).toBe('mode=subscription&line_items[0][price]=p&line_items[0][quantity]=1&metadata[user_id]=u');
  });
});

describe('subscriptionActive', () => {
  const end = new Date(1_800_000_000_000);
  it('keeps Plus for active and trialing, and for 7 days past due', () => {
    expect(subscriptionActive('active', null)).toBe(true);
    expect(subscriptionActive('trialing', null)).toBe(true);
    expect(subscriptionActive('past_due', end, end.getTime() + GRACE_MS - 1)).toBe(true);
    expect(subscriptionActive('past_due', end, end.getTime() + GRACE_MS + 1)).toBe(false);
    expect(subscriptionActive('canceled', end, 0)).toBe(false);
    expect(subscriptionActive('none', null)).toBe(false);
  });
});

describe('notesMarkdown', () => {
  it('groups by book and quotes highlights', () => {
    const at = new Date();
    const md = notesMarkdown([
      { title: 'A', authors: 'X', kind: 'highlight', quote: 'one\ntwo', note: 'mine', label: 'Ch 1', createdAt: at },
      { title: 'A', authors: 'X', kind: 'bookmark', quote: '', note: '', label: 'Page 3', createdAt: at },
    ]);
    expect(md).toContain('## A by X');
    expect(md).toContain('> one\n> two\n> (Ch 1)\n\nmine');
    expect(md).toContain('- Bookmark (Page 3)');
  });
});
