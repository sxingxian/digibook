import { strToU8, zipSync, type Zippable } from 'fflate';
import { openZip, zipProblem } from './zipcheck';

/**
 * Turns a document (Word, Markdown, web page, plain text) into an EPUB on this device, once, when it is added. From then
 * on it is a book like any other: chapters, highlights, search, offline. Only text, structure and pictures inside the
 * file are kept: no scripts, no styles, nothing fetched from elsewhere.
 */
export type DocKind = 'docx' | 'md' | 'html' | 'txt';
/** A long novel is 2 MB of text. More than this would stall a phone. */
export const MAX_TEXT = 30_000_000;

interface Source {
  html: string;
  title?: string;
  authors?: string;
  language?: string;
}

export const kindOf = (name: string): DocKind | null => {
  const end = /\.(\w+)$/.exec(name)?.[1]?.toLowerCase() ?? '';
  return end === 'txt' || end === 'text' ? 'txt' : end === 'md' || end === 'markdown' ? 'md' : /^x?html?$/.test(end) ? 'html' : null;
};

/** Files without a word about their encoding: UTF-8 if it reads as that, else the likely old one. */
export function decodeText(bytes: Uint8Array): string | null {
  const as = (name: string, fatal = true) => {
    try {
      return new TextDecoder(name, { fatal }).decode(bytes);
    } catch {
      return null;
    }
  };
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return as('utf-16le', false);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return as('utf-16be', false);
  if (bytes.subarray(0, 65536).includes(0)) return null; // Not text.
  const utf8 = as('utf-8');
  if (utf8 !== null) return utf8;
  // Mostly high bytes is a script of its own. Chinese is by far the most common one in old text files.
  // shortcut: Russian or Japanese files in an old encoding come out wrong; ask for the encoding if readers run into it.
  let high = 0;
  for (const b of bytes) if (b > 127) high++;
  return (high > bytes.length * 0.3 ? as('gb18030') : null) ?? as('windows-1252', false);
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const NUMBERED = /^(chapter|part|book|volume|act|kapitel|teil|chapitre|partie|cap[íi]tulo|parte|capitolo|hoofdstuk|deel|глава|часть)\s+(\d+|[ivxlc]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|the \w+)\b(.*)$/iu;
const NAMED = /^(prologue|epilogue|preface|foreword|introduction|afterword|prolog|epilog|vorwort|prólogo|epílogo|avant-propos)\.?$/iu;
const CHINESE = /^第\s*[\d０-９一二三四五六七八九十百千零〇两]+\s*[章回卷部节節幕話话]/;

export function isHeading(line: string): boolean {
  if (line.length > 90) return false;
  if (NAMED.test(line) || (CHINESE.test(line) && line.length < 40)) return true;
  const rest = NUMBERED.exec(line)?.[3];
  // "Chapter 4", "Chapter IV. The Sea", "Part One: Home", but not "Book I read last year".
  return rest !== undefined && /^\s*($|[.:\-–—]|["“‘(]?\p{Lu})/u.test(rest) && !/[,;]$/.test(line);
}

/** Plain text as chapters and paragraphs. Lines are joined where they were only broken to fit a width. */
export function readText(text: string): Source {
  const t = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/[\t\u3000\u00a0]/g, ' ');
  const out: string[] = [];
  for (const block of t.split(/\n[ ]*\n/)) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lines.length) continue;
    if (lines.length <= 2 && isHeading(lines[0]!) && lines.join(' ').length < 120) {
      out.push(`<h2>${esc(lines.join(' '))}</h2>`);
      continue;
    }
    const longest = Math.max(...lines.map((l) => l.length));
    const own = longest > 120 || /[\u3040-\u30ff\u4e00-\u9fff]/.test(block);
    if (own) for (const l of lines) out.push(isHeading(l) ? `<h2>${esc(l)}</h2>` : `<p>${esc(l)}</p>`);
    // Short lines together are verse or an address: their breaks are meant.
    else out.push(`<p>${lines.map(esc).join(lines.length > 1 && longest < 50 ? '<br>' : ' ')}</p>`);
  }
  // Project Gutenberg and others say it at the top.
  const said = (what: string) => new RegExp(`^${what}:\\s*(.{1,300})$`, 'm').exec(t.slice(0, 5000))?.[1]?.trim();
  return { html: out.join('\n'), title: said('Title'), authors: said('Author') };
}

async function readMarkdown(text: string): Promise<Source> {
  const { marked } = await import('marked');
  const front = /^---\n([\s\S]{0,5000}?)\n---\n/.exec(text.replace(/\r\n?/g, '\n'));
  const said = (what: string) => (front ? new RegExp(`^${what}:\\s*["']?(.{1,300}?)["']?\\s*$`, 'im').exec(front[1]!)?.[1] : undefined);
  return { html: await marked.parse(front ? text.replace(/\r\n?/g, '\n').slice(front[0].length) : text), title: said('title'), authors: said('author'), language: said('lang(?:uage)?') };
}

function readHtml(text: string): Source {
  const doc = new DOMParser().parseFromString(text, 'text/html');
  return { html: text, title: doc.title.trim() || undefined, authors: doc.querySelector('meta[name=author i]')?.getAttribute('content') ?? undefined, language: doc.documentElement.lang || undefined };
}

async function readWord(file: File): Promise<Source | null> {
  const zip = await openZip(file);
  try {
    if (zipProblem(zip.entries) || zip.entries!.some((e) => /\.xml$/i.test(e.filename) && e.uncompressedSize > MAX_TEXT * 4)) return null;
    const core = zip.entries!.find((e) => e.filename === 'docProps/core.xml' && e.uncompressedSize < 1_000_000);
    const about = core ? new DOMParser().parseFromString(await zip.text(core), 'application/xml') : null;
    const said = (tag: string) => about?.getElementsByTagNameNS('http://purl.org/dc/elements/1.1/', tag)[0]?.textContent?.trim() || undefined;
    const { default: mammoth } = await import('mammoth/mammoth.browser.js');
    const { value } = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() }, { styleMap: ["p[style-name='Title'] => h1:fresh", "p[style-name='Subtitle'] => p:fresh"] });
    return { html: value, title: said('title'), authors: said('creator'), language: said('language') };
  } finally {
    await zip.close();
  }
}

// ===== The book =====

const BLOCK = new Set('p h1 h2 h3 h4 h5 h6 ul ol dl pre blockquote table hr figure'.split(' '));
const KEEP = new Set([...BLOCK, ...'li dt dd thead tbody tfoot tr th td caption figcaption a b strong i em u s del ins sub sup small code kbd q cite br img span abbr ruby rt rp mark'.split(' ')]);
const DROP = new Set('script style iframe object embed template noscript svg math canvas video audio form input button select textarea head title link meta base'.split(' '));
const PLAIN = ['title', 'colspan', 'rowspan', 'lang', 'dir', 'start', 'alt'];
const safeId = (id: string) => `i-${id.replace(/[^\w-]/g, '_')}`;
const NS = 'http://www.w3.org/1999/xhtml';

interface Picture {
  name: string;
  type: string;
  bytes: Uint8Array;
}

/** Copies what a book needs into a clean document. Anything not named above is dropped, or replaced by what is in it. */
function clean(html: string) {
  const from = new DOMParser().parseFromString(html, 'text/html');
  const doc = document.implementation.createDocument(NS, 'html');
  const body = doc.createElementNS(NS, 'body');
  const pictures: Picture[] = [];
  const seen = new Map<string, string>();

  const picture = (src: string): string | null => {
    const have = seen.get(src);
    if (have) return have;
    const m = /^data:image\/(png|jpeg|gif|webp);base64,([\s\S]+)$/i.exec(src);
    if (!m) return null;
    try {
      const name = `p${pictures.length + 1}.${m[1]!.toLowerCase()}`;
      pictures.push({ name, type: `image/${m[1]!.toLowerCase()}`, bytes: Uint8Array.from(atob(m[2]!.replace(/\s/g, '')), (c) => c.charCodeAt(0)) });
      seen.set(src, name);
      return name;
    } catch {
      return null;
    }
  };

  const copy = (node: Node, to: Element, depth: number) => {
    for (const n of node.childNodes) {
      if (n.nodeType === Node.TEXT_NODE) {
        // eslint-disable-next-line no-control-regex -- these characters may not be in XML.
        to.append((n.textContent ?? '').replace(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, ''));
        continue;
      }
      if (!(n instanceof Element) || DROP.has(n.localName)) continue;
      let tag = n.localName;
      // Boxes without blocks of their own are paragraphs. Others give way to what is in them.
      if (!KEEP.has(tag) && /^(div|section|article|main|center|address)$/.test(tag) && ![...n.children].some((c) => BLOCK.has(c.localName) || /^(div|section|article|main|center)$/.test(c.localName))) tag = 'p';
      if (!KEEP.has(tag) || depth > 200) {
        copy(n, to, depth + 1);
        continue;
      }
      const el = doc.createElementNS(NS, tag);
      if (n.id) el.setAttribute('id', safeId(n.id));
      for (const a of PLAIN) if (n.hasAttribute(a)) el.setAttribute(a, n.getAttribute(a)!);
      if (tag === 'img') {
        const name = picture(n.getAttribute('src') ?? '');
        if (!name) continue;
        el.setAttribute('src', name);
        if (!el.hasAttribute('alt')) el.setAttribute('alt', '');
      }
      if (tag === 'a') {
        const href = n.getAttribute('href')?.trim() ?? '';
        if (/^#./.test(href)) el.setAttribute('href', `#${safeId(decode(href.slice(1)))}`);
        else if (/^(https?:|mailto:)/i.test(href)) el.setAttribute('href', href);
        const name = n.getAttribute('name');
        if (name && !n.id) el.setAttribute('id', safeId(name));
      }
      to.append(el);
      copy(n, el, depth + 1);
    }
  };
  copy(from.body, body, 0);

  // Loose words between blocks become paragraphs too.
  const blocks: Element[] = [];
  let loose: Element | null = null;
  for (const n of [...body.childNodes]) {
    if (n instanceof Element && BLOCK.has(n.localName)) {
      loose = null;
      blocks.push(n);
    } else if (loose || n.nodeType !== Node.TEXT_NODE || n.textContent!.trim()) {
      if (!loose) blocks.push((loose = doc.createElementNS(NS, 'p')));
      loose.append(n);
    }
  }
  return { blocks: blocks.filter((b) => b.textContent!.trim() || b.localName === 'hr' || b.querySelector('img, [id]')), pictures };
}
const decode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

const PIECE = 150_000;
/** Chapters start at the biggest kind of heading there is more than one of. A text without any is cut into even parts. */
function chapters(blocks: Element[]): { title: string; blocks: Element[] }[] {
  const level = [1, 2, 3].find((l) => blocks.filter((b) => b.localName === `h${l}`).length > 1);
  const out: { title: string; blocks: Element[]; size: number }[] = [];
  for (const b of blocks) {
    const h = /^h([1-6])$/.exec(b.localName)?.[1];
    const last = out.at(-1);
    const heading = level && h && Number(h) <= level;
    // A big heading straight after another (part, then chapter; title, then chapter) stays with it.
    const lone = last && last.blocks.every((x) => /^h[1-6]$/.test(x.localName)) && Number(h) > Number(last.blocks.at(-1)!.localName[1]);
    if (!last || (heading && !lone) || last.size > PIECE) out.push({ title: heading || h ? b.textContent!.replace(/\s+/g, ' ').trim().slice(0, 200) : '', blocks: [], size: 0 });
    else if (heading && lone) last.title = b.textContent!.replace(/\s+/g, ' ').trim().slice(0, 200);
    out.at(-1)!.blocks.push(b);
    out.at(-1)!.size += b.textContent!.length;
  }
  return out;
}

export function buildEpub(source: Source, fallbackTitle: string): Uint8Array<ArrayBuffer> | null {
  const { blocks, pictures } = clean(source.html);
  if (!blocks.length) return null;
  const parts = chapters(blocks);
  const only = blocks.filter((b) => b.localName === 'h1');
  const title = source.title || (only.length === 1 ? only[0]!.textContent!.replace(/\s+/g, ' ').trim() : '') || fallbackTitle;
  const language = /^[a-z]{2,3}(-[\w-]{1,20})?$/i.test(source.language ?? '') ? source.language! : 'und';

  // Links inside the document may now lead to another file.
  const home = new Map<string, number>();
  parts.forEach((p, i) => p.blocks.forEach((b) => [b, ...b.querySelectorAll('[id]')].forEach((e) => e.id && home.set(e.id, i))));
  for (const b of blocks)
    for (const a of b.querySelectorAll('a[href^="#"]')) {
      const to = home.get(a.getAttribute('href')!.slice(1));
      if (to === undefined) a.removeAttribute('href');
      else a.setAttribute('href', `c${to + 1}.xhtml${a.getAttribute('href')}`);
    }

  const xml = new XMLSerializer();
  const page = (head: string, body: string) =>
    strToU8(`<?xml version="1.0" encoding="utf-8"?>\n<html xmlns="${NS}" xmlns:epub="http://www.idpf.org/2007/ops" lang="${esc(language)}" xml:lang="${esc(language)}"><head><title>${esc(head)}</title></head><body>${body}</body></html>`);
  const named = parts.map((p, i) => ({ ...p, title: p.title || (i === 0 ? title : parts.some((x) => x.title) ? '' : `Part ${i + 1}`) }));
  const files: Zippable = {
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    'book/book.opf': strToU8(
      `<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:uuid:${crypto.randomUUID()}</dc:identifier><dc:title>${esc(title)}</dc:title>${source.authors ? `<dc:creator>${esc(source.authors)}</dc:creator>` : ''}<dc:language>${esc(language)}</dc:language><meta property="dcterms:modified">${new Date().toISOString().slice(0, 19)}Z</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${parts.map((_, i) => `<item id="c${i + 1}" href="c${i + 1}.xhtml" media-type="application/xhtml+xml"/>`).join('')}${pictures.map((p, i) => `<item id="p${i + 1}" href="${p.name}" media-type="${p.type}"/>`).join('')}</manifest><spine>${parts.map((_, i) => `<itemref idref="c${i + 1}"/>`).join('')}</spine></package>`,
    ),
    'book/nav.xhtml': page(title, `<nav epub:type="toc"><ol>${named.map((p, i) => (p.title ? `<li><a href="c${i + 1}.xhtml">${esc(p.title)}</a></li>` : '')).join('')}</ol></nav>`),
  };
  named.forEach((p, i) => (files[`book/c${i + 1}.xhtml`] = page(p.title || title, p.blocks.map((b) => xml.serializeToString(b)).join('\n'))));
  for (const p of pictures) files[`book/${p.name}`] = [p.bytes, { level: 0 }];
  return zipSync(files) as Uint8Array<ArrayBuffer>;
}

/** The document as an EPUB file, or why not. */
export async function toEpub(file: File, kind: DocKind, name: string): Promise<File | 'long' | 'damaged' | 'type'> {
  let source: Source | null;
  if (kind === 'docx') source = await readWord(file).catch(() => null);
  else {
    if (file.size > MAX_TEXT) return 'long';
    const text = decodeText(new Uint8Array(await file.arrayBuffer()));
    if (text === null) return 'type';
    source = kind === 'txt' ? readText(text) : kind === 'md' ? await readMarkdown(text) : readHtml(text);
  }
  if (!source) return 'damaged';
  if (kind === 'docx' && source.html.replace(/<img[^>]*>/g, '').length > MAX_TEXT) return 'long';
  const epub = buildEpub(source, name);
  return epub ? new File([epub], `${name}.epub`, { type: 'application/epub+zip' }) : 'damaged';
}
