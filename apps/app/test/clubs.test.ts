import { describe, expect, it } from 'vitest';
import { ago, cutQuote, MAX_QUOTE, repliesTo, threads, type ClubPage } from '../src/lib/clubs';

const note = (id: string, parentId: string | null = null) => ({ id, parentId, by: 'u', quote: '', note: id, label: '', progress: 0, createdAt: '' });
const club = { notes: [note('1'), note('2'), note('3', '1'), note('4', '1')] } as ClubPage;

describe('club notes', () => {
  it('puts the newest first and answers in order under their note', () => {
    expect(threads(club).map((n) => n.id)).toEqual(['2', '1']);
    expect(repliesTo(club, '1').map((n) => n.id)).toEqual(['3', '4']);
  });
  it('cuts a long quote at a word, within the limit', () => {
    expect(cutQuote('short')).toBe('short');
    const cut = cutQuote('word '.repeat(200));
    expect(cut.length).toBeLessThanOrEqual(MAX_QUOTE);
    expect(cut).toMatch(/word…$/);
  });
  it('says when, by the day on the calendar', () => {
    const now = new Date(2026, 11, 31, 0, 30);
    expect(ago(new Date(2026, 11, 31, 0, 10).toISOString(), now)).toBe('Today');
    expect(ago(new Date(2026, 11, 30, 23, 50).toISOString(), now)).toBe('Yesterday');
    expect(ago(new Date(2026, 11, 26).toISOString(), now)).toBe('5 days ago');
    expect(ago(new Date(2026, 10, 1).toISOString(), now)).toBe('Nov 1, 2026');
  });
});
