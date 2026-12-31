import { ClubIcon, CopyIcon, DictionaryIcon, PencilIcon, TranslateIcon, TrashIcon } from '../icons';
import type { NoteColor } from '../lib/library';
import { ColorDots } from './ReaderPanels';

/** Over selected text, or over a highlight that was tapped: colours above, tools below. The same in both readers. */
export function SelectionMenu({
  at,
  color,
  onColor,
  onCopy,
  onLookup,
  onTranslate,
  onNote,
  onShare,
  onRemove,
}: {
  at: { x: number; y: number; below: boolean };
  color: NoteColor | null;
  onColor: (c: NoteColor) => void;
  onCopy: () => void;
  onLookup: () => void;
  /** Left out where translation is not switched on. */
  onTranslate?: () => void;
  onNote: () => void;
  /** When a club reads this book. */
  onShare?: () => void;
  onRemove?: () => void;
}) {
  return (
    <div className={`hlpop${at.below ? ' below' : ''}`} role="dialog" aria-label={onRemove ? 'Highlight' : 'Selected text'} style={{ left: at.x, top: at.y }}>
      <span>
        <ColorDots value={color} onPick={onColor} />
      </span>
      <span>
        <button type="button" className="icon" aria-label="Copy" title="Copy" onClick={onCopy}>
          <CopyIcon />
        </button>
        <button type="button" className="icon" aria-label="Look up" title="Look up" onClick={onLookup}>
          <DictionaryIcon />
        </button>
        {onTranslate && (
          <button type="button" className="icon" aria-label="Translate" title="Translate" onClick={onTranslate}>
            <TranslateIcon />
          </button>
        )}
        <button type="button" className="icon" aria-label="Note" title="Note" onClick={onNote}>
          <PencilIcon />
        </button>
        {onShare && (
          <button type="button" className="icon" aria-label="Share with the club" title="Share with the club" onClick={onShare}>
            <ClubIcon />
          </button>
        )}
        {onRemove && (
          <button type="button" className="icon" aria-label="Remove highlight" title="Remove highlight" onClick={onRemove}>
            <TrashIcon />
          </button>
        )}
      </span>
    </div>
  );
}
