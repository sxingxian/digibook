// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LANGUAGES, languageName, likelyLanguage } from '../src/lib/languages';
import { fit, peopleIn, ROOM, textOf, textUpTo } from '../src/lib/sofar';

const page = (body: string) => new DOMParser().parseFromString(`<html xmlns="http://www.w3.org/1999/xhtml"><head><title>No</title></head><body>${body}</body></html>`, 'application/xhtml+xml');

describe('the words so far', () => {
  it('gives a line for each paragraph, without scripts, styles or ruby readings', () => {
    const doc = page('<style>p{}</style><h1>One</h1><div><p>It was\n  <i>dark</i>.</p><p>Then<br/>light. <ruby>漢<rt>kan</rt></ruby></p></div><script>x()</script>');
    expect(textOf(doc.documentElement)).toBe('One\nIt was dark.\nThen\nlight. 漢');
  });
  it('stops at the end of the page on screen', () => {
    const doc = page('<p>Seen before.</p><p id="a">On this page. The butler did it.</p><p>Later.</p>');
    const r = doc.createRange();
    const t = doc.getElementById('a')!.firstChild!;
    r.setStart(t, 0);
    r.setEnd(t, 13);
    expect(textUpTo(r)).toBe('Seen before.\nOn this page.');
  });
});

describe('a long book', () => {
  const lines = Array.from({ length: 900 }, (_, i) => `Line ${i}. ${'The sea was calm and nobody spoke. '.repeat(8)}`);
  lines[333] = 'The harpooner Queequeg sold his embalmed head in New Bedford.';
  const text = lines.join('\n');
  it('is sent whole when it fits', () => {
    expect(fit('Short.')).toEqual({ text: 'Short.', whole: true });
  });
  it('keeps the start, the latest pages and pieces between, in order and within the room', () => {
    const r = fit(text);
    expect(r.whole).toBe(false);
    expect(r.text.length).toBeLessThanOrEqual(ROOM);
    expect(r.text.length).toBeGreaterThan(ROOM * 0.9);
    const nums = [...r.text.matchAll(/^Line (\d+)/gm)].map((m) => +m[1]!);
    expect(nums[0]).toBe(0);
    expect(nums.at(-1)).toBe(899);
    expect(nums).toEqual([...nums].sort((a, b) => a - b));
    for (const part of [100, 250, 400, 550]) expect(nums.some((n) => Math.abs(n - part) < 60), String(part)).toBe(true);
    expect(r.text).toContain('\n[...]\n');
  });
  it('finds the passage a question is about', () => {
    expect(fit(text).text.includes('Queequeg') && fit(text, 'x').text.includes('Queequeg')).toBe(false);
    expect(fit(text, 'What did Queequeg sell?').text).toContain('embalmed head');
  });
  it('copes with one endless line', () => {
    const r = fit('word '.repeat(60_000));
    expect(r.text.length).toBeLessThanOrEqual(ROOM);
    expect(r.text.length).toBeGreaterThan(ROOM * 0.9);
  });
});

it('reads the list of people', () => {
  expect(peopleIn('- Ishmael: a sailor: the narrator\n2. Ahab: the captain\n\nnone\nSomeone else')).toEqual([
    { name: 'Ishmael', who: 'a sailor: the narrator' },
    { name: 'Ahab', who: 'the captain' },
    { name: '', who: 'Someone else' },
  ]);
  expect(peopleIn('None.')).toEqual([]);
});

describe('languages', () => {
  it('are the ones the API takes, and all have a name', () => {
    const src = readFileSync('../../workers/api/src/routes/help.ts', 'utf8');
    expect([...src.match(/LANGUAGES = \[(.*?)\]/)![1]!.matchAll(/'([^']+)'/g)].map((m) => m[1])).toEqual(LANGUAGES);
    for (const l of LANGUAGES) expect(languageName(l)).not.toBe(l);
  });
  it("start at the reader's own, unless the book is in it", () => {
    expect(likelyLanguage(['zh-TW', 'en'], 'en')).toBe('zh-Hant');
    expect(likelyLanguage(['zh-SG'], 'en')).toBe('zh-Hans');
    expect(likelyLanguage(['en-SG', 'ms'], 'en-GB')).toBe('ms');
    expect(likelyLanguage(['en-SG'], 'fr')).toBe('en');
    expect(likelyLanguage(['no'], null)).toBe('nb');
  });
});
