/** The kinds of book file digibook opens. Comics (CBZ) use the page reader with PDF; the rest is text that flows. */
export const FORMATS = {
  epub: 'application/epub+zip',
  pdf: 'application/pdf',
  cbz: 'application/vnd.comicbook+zip',
  mobi: 'application/x-mobipocket-ebook',
  azw3: 'application/vnd.amazon.ebook',
  fb2: 'application/x-fictionbook+xml',
} as const;
export type Format = keyof typeof FORMATS;
export const inPages = (f: Format) => f === 'pdf' || f === 'cbz';

/** For a file picker. A phone may not know these endings, so the kinds are named too. */
export const ACCEPT = ['.epub,.pdf,.cbz,.mobi,.azw,.azw3,.prc,.fb2,.fbz,.zip', ...Object.values(FORMATS)].join();
