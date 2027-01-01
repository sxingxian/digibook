import type { Me } from '../App';
import { link } from '../router';

/** Books, highlights, saved words and clubs: the parts of the library. */
export function LibrarySwitch({ on, me }: { on: 'books' | 'highlights' | 'words' | 'clubs'; me: Me }) {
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
      {(me.clubs || me.features?.includes('clubs')) && (
        <a href="/library/clubs" aria-current={on === 'clubs' ? 'page' : undefined} onClick={link}>
          Clubs
        </a>
      )}
    </nav>
  );
}
