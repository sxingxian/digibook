import type { Me } from '../App';
import { link } from '../router';

/** Books, highlights and saved words: the parts of the library. */
export function LibrarySwitch({ on, me }: { on: 'books' | 'highlights' | 'words'; me: Me }) {
  return (
    <nav className="seg libsw" aria-label="Show">
      <a href="/library" aria-current={on === 'books' ? 'page' : undefined} onClick={link}>
        Books
      </a>
      <a href="/library/highlights" aria-current={on === 'highlights' ? 'page' : undefined} onClick={link}>
        Highlights
      </a>
      {me.features?.includes('words') && (
        <a href="/library/words" aria-current={on === 'words' ? 'page' : undefined} onClick={link}>
          Words
        </a>
      )}
    </nav>
  );
}
