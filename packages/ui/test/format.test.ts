import { describe, expect, it } from 'vitest';
import { formatBytes } from '../src/format';

describe('formatBytes', () => {
  it('uses decimal units', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(999)).toBe('999 B');
    expect(formatBytes(1500)).toBe('1.5 KB');
    expect(formatBytes(10_000_000_000)).toBe('10 GB');
  });
});
