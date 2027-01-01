import { describe, expect, it, vi } from 'vitest';
vi.mock('@digibook/ui', () => ({ api: vi.fn() }));
import { runs } from '../src/lib/clock';

const read = (...days: string[]) => days.map((day) => ({ day, seconds: 600 }));
describe('days in a row', () => {
  it('counts back from today, or from yesterday while today is still young', () => {
    expect(runs(read('2026-12-29', '2026-12-30', '2026-12-31'), '2026-12-31').now).toBe(3);
    expect(runs(read('2026-12-29', '2026-12-30'), '2026-12-31').now).toBe(2);
    expect(runs(read('2026-12-29'), '2026-12-31').now).toBe(0);
  });
  it('crosses months and years, and skips days with only a glance', () => {
    expect(runs([...read('2026-12-31', '2027-01-01', '2027-01-02'), { day: '2026-12-30', seconds: 20 }], '2027-01-02')).toEqual({ now: 3, longest: 3 });
    expect(runs([...read('2026-02-27', '2026-02-28', '2026-03-01'), ...read('2026-05-01')], '2026-05-01')).toEqual({ now: 1, longest: 3 });
    expect(runs([], '2026-05-01')).toEqual({ now: 0, longest: 0 });
  });
});
