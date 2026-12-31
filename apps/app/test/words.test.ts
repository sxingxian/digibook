// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { dueToday, forAnki, nearby, sentenceAt, split, when, type SavedWord } from '../src/lib/words';

const w = (over: Partial<SavedWord>): SavedWord => ({ id: 'a', word: 'hillock', meaning: 'a small hill', sentence: '', language: 'en', bookId: null, title: 'T', due: '2026-12-31T10:00:00', createdAt: '', ...over });
const now = new Date(2026, 11, 31, 23, 30);

describe('the sentence around a word', () => {
  const range = (doc: Document, word: string) => {
    const walk = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const i = (walk.currentNode as Text).data.indexOf(word);
      if (i < 0) continue;
      const r = doc.createRange();
      r.setStart(walk.currentNode, i);
      r.setEnd(walk.currentNode, i + word.length);
      return r;
    }
    throw new Error('not there');
  };
  const page = (html: string) => new DOMParser().parseFromString(html, 'text/html');
  it('stays in the paragraph, across bold and links, and leaves reading aids out', () => {
    const doc = page('<p>Before.</p><p>One came. The <b>dark</b>ling <ruby>漢<rt>kan</rt></ruby> heavens\n  fell! Then rain.</p><p>After.</p>');
    expect(nearby(range(doc, 'heavens'), 'en')).toEqual({ sentence: 'The darkling 漢 heavens fell!', paragraph: 'One came. The darkling 漢 heavens fell! Then rain.' });
  });
  it('puts spaces between the lines of a PDF', () => {
    const doc = page('<div class="t"><span>The river was</span><span>very high. It fell.</span></div>');
    expect(nearby(range(doc, 'high'), null, doc.querySelector('.t')!)).toEqual({ sentence: 'The river was very high.', paragraph: '' });
  });
  it('cuts a very long sentence at spaces', () => {
    const long = 'word '.repeat(300) + 'target ' + 'more '.repeat(300);
    const s = sentenceAt(long, 1500, 1506, 'en');
    expect(s).toMatch(/^…word .*target.* more…$/);
    expect(s.length).toBeLessThan(700);
  });
  it('lives with a language nobody knows', () => expect(sentenceAt('A b. C d.', 5, 6, 'x-not a tag')).toBe('C d.'));
  it('marks the word', () => {
    expect(split('The Hillock stood', 'hillock')).toEqual(['The ', 'Hillock', ' stood']);
    expect(split('Nothing', 'hillock')).toEqual(['Nothing', '', '']);
  });
});

describe('review', () => {
  it('takes what is due by the end of today, oldest first, up to twenty with those done', () => {
    const list = [w({ id: '1', due: new Date(2027, 0, 1, 0, 5).toISOString() }), w({ id: '2', due: new Date(2026, 11, 31, 23, 59).toISOString() }), w({ id: '3', due: new Date(2026, 11, 1).toISOString() })];
    expect(dueToday(list, 0, now).map((x) => x.id)).toEqual(['3', '2']);
    expect(dueToday(Array.from({ length: 50 }, () => list[2]!), 15, now)).toHaveLength(5);
    expect(dueToday(list, 25, now)).toEqual([]);
  });
  it('says when', () => {
    const on = (days: number) => when(new Date(2026, 11, 31 + days, 1).toISOString(), now);
    expect([-9, 0, 1, 4, 21, 90, 800].map(on)).toEqual(['Today', 'Today', 'Tomorrow', 'In 4 days', 'In 3 weeks', 'In 3 months', 'In 2 years']);
  });
});

it('makes a file Anki reads, whatever is in the words', () => {
  const rows = forAnki([w({ meaning: 'a "small"\thill\nor =1+1' })]).trim().split('\n');
  expect(rows).toHaveLength(4);
  expect(rows[3]).toBe('"hillock"\t"a ""small"" hill or =1+1"\t""\t"T"');
});
