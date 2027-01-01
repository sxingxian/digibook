/** The kinds of book file digibook opens. Comics (CBZ) use the page reader with PDF; the rest is text that flows. */
export const FORMATS = {
  epub: 'application/epub+zip',
  pdf: 'application/pdf',
  cbz: 'application/vnd.comicbook+zip',
  mobi: 'application/x-mobipocket-ebook',
  azw3: 'application/vnd.amazon.ebook',
  fb2: 'application/x-fictionbook+xml',
  m4b: 'audio/mp4',
  mp3: 'audio/mpeg',
} as const;
export type Format = keyof typeof FORMATS;
export const isAudio = (f: Format | undefined) => f === 'm4b' || f === 'mp3';
export const inPages = (f: Format) => f === 'pdf' || f === 'cbz';

/** Comics in other archives become CBZ, and documents become EPUB, on the device when they are added (unpack.ts, toepub.ts). */
export const OPENS = 'EPUB, PDF, MOBI, AZW3, FB2, CBZ, CBR, CB7, CBT, DOCX, TXT, Markdown and HTML';

/** For a file picker. A phone may not know these endings, so the kinds are named too. */
export const ACCEPT = ['.epub,.pdf,.cbz,.mobi,.azw,.azw3,.prc,.fb2,.fbz,.zip,.cbr,.rar,.cb7,.7z,.cbt,.tar,.docx,.txt,.md,.markdown,.html,.htm,.xhtml', ...Object.values(FORMATS).filter((t) => !t.startsWith('audio/')), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'text/plain', 'text/markdown', 'text/html', 'application/vnd.comicbook-rar', 'application/x-cbr'].join();
/** Where audiobooks are switched on. */
export const ACCEPT_AUDIO = `${ACCEPT},.m4b,.m4a,.mp3,audio/mp4,audio/x-m4b,audio/mpeg`;
