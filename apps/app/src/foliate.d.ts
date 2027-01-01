// foliate-js ships plain ES modules without types. Only the parts digibook uses are described here.
declare module 'foliate-js/view.js' {
  export function makeBook(file: File | Blob): Promise<FoliateBook>;
}
declare module 'foliate-js/vendor/zip.js' {
  export function configure(opts: { useWebWorkers: boolean }): void;
  export class BlobReader {
    constructor(blob: Blob);
  }
  export class TextWriter {}
  export class BlobWriter {
    constructor(type?: string);
  }
  export class ZipReader {
    constructor(reader: BlobReader);
    getEntries(): Promise<ZipEntry[]>;
    close(): Promise<void>;
  }
  export interface ZipEntry {
    filename: string;
    directory: boolean;
    compressedSize: number;
    uncompressedSize: number;
    encrypted: boolean;
    getData(writer: TextWriter | BlobWriter): Promise<string | Blob>;
  }
}

interface FoliateTocItem {
  label: string;
  href: string;
  subitems?: FoliateTocItem[];
}
type FoliateText = string | Record<string, string>;
interface FoliateBook {
  metadata?: {
    title?: FoliateText;
    author?: FoliateText | { name?: FoliateText } | (FoliateText | { name?: FoliateText })[];
    language?: string | string[];
  };
  toc?: FoliateTocItem[];
  getCover?(): Promise<Blob | null>;
  transformTarget?: EventTarget;
  /** MOBI and AZW3 write their pages through this. */
  serializer?: { serializeToString(doc: Document): string };
  /** EPUB: the package file. */
  resources?: { opf?: Document };
  loadText?(href: string): Promise<string | null>;
  loadBlob?(href: string): Promise<Blob | null>;
  sections?: { id?: string; cfi?: string; mediaOverlay?: { href: string } | null; createDocument?(): Promise<Document>; load?(): unknown; unload?(): void }[];
  resolveHref?(href: string): { index: number; anchor(doc: Document): Element | Range | null } | null | Promise<{ index: number; anchor(doc: Document): Element | Range | null } | null>;
}
interface OpdsLink {
  rel?: string | string[] | null;
  href?: string | null;
  type?: string | null;
  title?: string | null;
  properties?: { size?: number };
}
interface OpdsPart {
  metadata?: { title?: unknown; author?: unknown };
  links?: OpdsLink[];
  navigation?: (OpdsLink & { title?: string })[];
  publications?: { metadata?: { title?: unknown; author?: unknown }; links?: OpdsLink[]; images?: OpdsLink[] }[];
}
interface OpdsFeed extends OpdsPart {
  groups?: OpdsPart[];
}
declare module 'foliate-js/opds.js' {
  export const REL: { ACQ: string; COVER: string[]; THUMBNAIL: string[] };
  export function isOPDSCatalog(type: string): boolean;
  export function getFeed(doc: Document): OpdsFeed;
  export function getOpenSearch(doc: Document): { search(map: Map<string | null, Map<string, string>>): string };
}
declare module 'foliate-js/overlayer.js' {
  export class Overlayer {
    static highlight: unknown;
    static underline: unknown;
  }
}
declare module 'foliate-js/epubcfi.js' {
  export function collapse(cfi: string, toEnd?: boolean): string;
  export function compare(a: string, b: string): number;
  export function fromRange(range: Range): string;
  export function joinIndir(...cfis: string[]): string;
  export const fake: { fromIndex(index: number): string };
}
