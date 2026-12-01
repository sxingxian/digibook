// Copies PDF.js's character maps and standard fonts into public/pdfjs so they are served from our own origin.
import { cpSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const root = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
const out = new URL('../public/pdfjs/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
for (const dir of ['cmaps', 'standard_fonts']) cpSync(join(root, dir), join(out, dir), { recursive: true });
