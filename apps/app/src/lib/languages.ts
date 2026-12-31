/** What a selection can be translated into. The API takes the same list (workers/api/src/routes/help.ts). */
export const LANGUAGES = ['af', 'ar', 'bg', 'bn', 'ca', 'cs', 'da', 'de', 'el', 'en', 'es', 'et', 'fa', 'fi', 'fil', 'fr', 'he', 'hi', 'hr', 'hu', 'id', 'it', 'ja', 'ko', 'lt', 'lv', 'ms', 'my', 'nb', 'nl', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'sr-Latn', 'sv', 'ta', 'te', 'th', 'tr', 'uk', 'ur', 'vi', 'zh-Hans', 'zh-Hant'];

const names = new Intl.DisplayNames(['en'], { type: 'language' });
export const languageName = (code: string) => {
  try {
    return names.of(code) ?? code;
  } catch {
    return code;
  }
};

/** The reader's own language out of the list, by what their browser asks for. */
export function likelyLanguage(asked: readonly string[], book: string | null): string {
  const base = (l: string) => l.toLowerCase().split('-')[0]!;
  for (const a of asked) {
    if (base(a) === 'zh') return /hant|tw|hk|mo/i.test(a) ? 'zh-Hant' : 'zh-Hans';
    const hit = LANGUAGES.find((l) => base(l) === (base(a) === 'no' ? 'nb' : base(a)));
    if (hit && hit !== base(book ?? '')) return hit; // Into the language the book is already in helps nobody.
  }
  return base(book ?? '') === 'en' ? 'es' : 'en';
}
