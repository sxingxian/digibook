import { ApiError } from '@digibook/ui';
import { describe, expect, it, vi } from 'vitest';
import type { Note } from '../src/lib/library';
import { applyOps, later } from '../src/lib/notes';

// lib/offline reaches the theme code, which asks the browser for its colour scheme as it loads.
vi.hoisted(() => Object.assign(globalThis, { matchMedia: () => ({ matches: false, addEventListener() {} }), localStorage: { getItem: () => null } }));

const note = (id: string, p: Partial<Note> = {}): Note => ({ id, bookId: 'b', kind: 'highlight', locator: id, color: 'yellow', quote: id, note: '', label: '', progress: 0, createdAt: '', ...p });

describe('changes to highlights that are not sent yet', () => {
  it("go on top of the server's list, in order", () => {
    const out = applyOps([note('a'), note('b')], [
      { op: '1', type: 'add', note: note('c') },
      { op: '2', type: 'update', id: 'c', patch: { color: 'blue' } },
      { op: '3', type: 'update', id: 'a', patch: { note: 'mine' } },
      { op: '4', type: 'delete', id: 'b' },
    ]);
    expect(out.map((n) => [n.id, n.color, n.note])).toEqual([['a', 'yellow', 'mine'], ['c', 'blue', '']]);
  });
  it('are not doubled when the server already has them', () => {
    expect(applyOps([note('a')], [{ op: '1', type: 'add', note: note('a') }])).toHaveLength(1);
  });
  it('wait for a better moment, unless the server says no', () => {
    for (const s of [0, 401, 429, 500, 503]) expect(later(new ApiError(s, 'x', 'x')), String(s)).toBe(true);
    for (const s of [400, 404, 409]) expect(later(new ApiError(s, 'x', 'x')), String(s)).toBe(false);
  });
});
