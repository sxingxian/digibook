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
    getData(writer: TextWriter): Promise<string>;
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
  sections?: { createDocument?(): Promise<Document>; load?(): unknown; unload?(): void }[];
  resolveHref?(href: string): { index: number; anchor(doc: Document): Element | Range | null } | null | Promise<{ index: number; anchor(doc: Document): Element | Range | null } | null>;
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
}
