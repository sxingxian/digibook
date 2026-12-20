// Copies the PDF.js data files into public/pdfjs so they are served from our own origin: character maps, standard
// fonts, colour profiles and the image decoders (JPEG 2000 and JBIG2, used by most scanned and image-heavy PDFs).
// PDF scripting (quickjs) is left out on purpose: the reader never runs scripts from a book.
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const root = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
const out = new URL('../public/pdfjs/', import.meta.url).pathname;
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const dir of ['cmaps', 'standard_fonts', 'iccs']) cpSync(join(root, dir), join(out, dir), { recursive: true });
cpSync(join(root, 'wasm'), join(out, 'wasm'), { recursive: true, filter: (src) => !/quickjs/i.test(src) });
