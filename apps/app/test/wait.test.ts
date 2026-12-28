import { describe, expect, it } from 'vitest';
import { headline, ofBytes, timeLeft } from '../src/lib/wait';

describe('words while waiting', () => {
  it('counts in the unit of the whole', () => {
    expect(ofBytes(0.42, 12_400_000)).toBe('5.2 of 12.4 MB');
    expect(ofBytes(0.01, 12_400_000)).toBe('0.1 of 12.4 MB');
    expect(ofBytes(0.22, 142_000_000)).toBe('31 of 142 MB');
    expect(ofBytes(1, 640)).toBe('640 of 640 B');
  });
  it('only speaks of time once a download is really slow', () => {
    expect(timeLeft(3000, 0.01)).toBeNull(); // too early to say
    expect(timeLeft(10_000, 0.9)).toBeNull(); // nearly there
    expect(timeLeft(10_000, 0)).toBeNull();
    expect(timeLeft(10_000, 0.2)).toBe('about a minute left');
    expect(timeLeft(50_000, 0.22)).toBe('about 3 minutes left');
    expect(timeLeft(60_000, 0.005)).toBe('more than an hour left');
  });
  it('splits an error after its first sentence', () => {
    expect(headline('The download stopped. Check your connection.')).toEqual(['The download stopped.', 'Check your connection.']);
    expect(headline("You're offline, and this book isn't here.")).toEqual(["You're offline, and this book isn't here.", '']);
  });
});
