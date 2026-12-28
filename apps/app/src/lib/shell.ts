/**
 * The placeholder screens live once, in index.html, so they show before this script has even loaded. They are read here,
 * before React takes the page over, and shown again while the session or the first list of books is on its way.
 */
const root = document.getElementById('root');
const part = (name: string) => root?.querySelector(`.sk-${name}`)?.outerHTML ?? '';

export const SHELL = { all: root?.innerHTML ?? '', reading: part('reading'), library: part('library') };
export type Boot = 'reading' | 'library' | 'read' | 'other';
/** Same rules as public/theme.js, which picks the placeholder for the very first moment. */
export const bootFor = (path: string): Boot => (path === '/' ? 'reading' : path === '/library' ? 'library' : path.startsWith('/read/') ? 'read' : 'other');
