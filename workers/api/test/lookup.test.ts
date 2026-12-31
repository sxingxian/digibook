import { describe, expect, it } from 'vitest';
import { entriesOf, plain } from '../src/routes/lookup';

describe('dictionary answers', () => {
  it('turns markup into plain text', () => {
    expect(plain('<a href="/x">Growing</a> dark;<style>.a{b:c}</style> in&nbsp;the &#8220;dark&#x201D; &amp; dim')).toBe('Growing dark; in the “dark” & dim');
  });
  it("uses the book's language first, then English, and skips empty meanings", () => {
    const u = (language: string, d: string[]) => [{ partOfSpeech: 'Noun', language, definitions: d.map((definition) => ({ definition })) }];
    const body = { en: u('English', ['', 'A gift']), de: u('German', ['poison']) };
    expect(entriesOf(body, 'de')[0]).toEqual({ part: 'Noun', language: 'German', meanings: ['poison'] });
    expect(entriesOf(body, 'fr')[0]!.meanings).toEqual(['A gift']);
    expect(entriesOf({ en: u('English', ['']) }, 'en')).toEqual([]);
  });
});
