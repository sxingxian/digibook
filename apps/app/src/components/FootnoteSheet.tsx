import { CloseIcon } from '../icons';
import { noteContent } from '../lib/footnote';

export interface Footnote {
  label: string;
  el: Element;
  /** Turns to the note's own place in the book. Missing when the book keeps the note off its pages. */
  go?: () => void;
}

export function FootnoteSheet({ note, onClose }: { note: Footnote; onClose: () => void }) {
  return (
    <div className="pop low" role="dialog" aria-label={`Note ${note.label}`}>
      <div className="sheethead">
        <h2>Note {note.label}</h2>
        <button className="icon" type="button" aria-label="Close" onClick={onClose}>
          <CloseIcon />
        </button>
      </div>
      <div className="found note">{noteContent(note.el)}</div>
      {note.go && (
        <button
          type="button"
          className="btn line"
          onClick={() => {
            onClose();
            note.go!();
          }}
        >
          Go to the note
        </button>
      )}
    </div>
  );
}
