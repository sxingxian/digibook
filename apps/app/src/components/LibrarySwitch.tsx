import { link } from '../router';

/** Books or highlights: the two halves of the library. */
export function LibrarySwitch({ on }: { on: 'books' | 'highlights' }) {
  return (
    <nav className="seg libsw" aria-label="Show">
      <a href="/library" aria-current={on === 'books' ? 'page' : undefined} onClick={link}>
        Books
      </a>
      <a href="/library/highlights" aria-current={on === 'highlights' ? 'page' : undefined} onClick={link}>
        Highlights
      </a>
    </nav>
  );
}
