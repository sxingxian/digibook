import { useLayoutEffect } from 'react';
import { bootFor, SHELL } from '../lib/shell';

/** The app while it starts: its own bars, and the shapes of the screen being opened. Never a title, until the session is known. Nothing for someone who isn't signed in here (`known`): the door comes next. */
export function Starting({ path, known }: { path: string; known: boolean }) {
  useLayoutEffect(() => {
    delete document.documentElement.dataset.boot; // From here on this element says what shows.
  }, []);
  return <div className="boot" data-boot={known ? bootFor(path) : 'none'} aria-busy="true" dangerouslySetInnerHTML={{ __html: SHELL.all }} />;
}

/** The shapes of a list of books that is still on its way. */
export const Shapes = ({ of }: { of: 'reading' | 'library' }) => (
  <div className="boot" data-boot={of} aria-busy="true">
    <p className="sr" role="status">
      Loading your books
    </p>
    <div dangerouslySetInnerHTML={{ __html: SHELL[of] }} />
  </div>
);

/** A few pale lines where text or rows will be. */
export const Lines = ({ n = 4, label }: { n?: number; label: string }) => (
  <div className="lines" role="status">
    <span className="sr">{label}</span>
    {Array.from({ length: n }, (_, i) => (
      <span key={i} className="sk" aria-hidden="true" />
    ))}
  </div>
);
