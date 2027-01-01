import { api, ApiError } from '@digibook/ui';
import { useEffect, useState } from 'react';
import { CloseIcon } from '../icons';
import { Hear, SaveWord, type Saving } from './SaveWord';

interface Word {
  title: string;
  entries: { part: string; language: string; meanings: string[] }[];
  url: string | null;
}
interface Article {
  title: string;
  about: string;
  text: string;
  url: string | null;
}
type Kind = 'word' | 'wiki';
type Found = { word?: Word; wiki?: Article };

/** What a word means, or what Wikipedia says about it, over the page. */
export function LookupSheet({ text, lang, saving, onClose }: { text: string; lang: string | null; saving?: Saving; onClose: () => void }) {
  // One or two words are looked up as a word; a longer selection is a name or a subject.
  const [kind, setKind] = useState<Kind>(text.split(/\s+/).length > 2 ? 'wiki' : 'word');
  const [found, setFound] = useState<Found>({});
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (found[kind]) return;
    let live = true;
    setError(null);
    api<Word & Article>(`/lookup?${new URLSearchParams({ kind, q: text, lang: lang ?? 'en' })}`).then(
      (r) => live && setFound((f) => ({ ...f, [kind]: r })),
      (e) => live && setError(e instanceof ApiError ? e.message : 'That did not work. Try again.'),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, text, lang]);

  const { word, wiki } = found;
  const now = kind === 'word' ? word : wiki;
  const site = kind === 'word' ? 'Wiktionary' : 'Wikipedia';
  return (
    <div className="pop low" role="dialog" aria-label={`Look up ${text}`}>
      <div className="sheethead">
        <div className="seg" role="group" aria-label="Look up in">
          <button type="button" aria-pressed={kind === 'word'} onClick={() => setKind('word')}>
            Dictionary
          </button>
          <button type="button" aria-pressed={kind === 'wiki'} onClick={() => setKind('wiki')}>
            Wikipedia
          </button>
        </div>
        <button className="icon" type="button" aria-label="Close" onClick={onClose}>
          <CloseIcon />
        </button>
      </div>
      <div className="found" aria-live="polite">
        <div className="wd1">
          <h2>{now?.title ?? text}</h2>
          {kind === 'word' && <Hear word={text} lang={lang} />}
        </div>
        {error ? (
          <p>{error}</p>
        ) : !now ? (
          <div className="lines" role="status" aria-label="Looking it up">
            <span className="sk" />
            <span className="sk" />
            <span className="sk" />
          </div>
        ) : kind === 'word' ? (
          word!.entries.length ? (
            word!.entries.map((e, i) => (
              <div key={i}>
                <p className="meta">{[e.part, e.language].filter(Boolean).join(', ')}</p>
                <ol>
                  {e.meanings.map((m, j) => (
                    <li key={j}>{m}</li>
                  ))}
                </ol>
              </div>
            ))
          ) : (
            <p>Not in the dictionary. Wikipedia may know it.</p>
          )
        ) : (
          <>
            {wiki!.about && <p className="meta">{wiki!.about}</p>}
            <p>{wiki!.text || 'Wikipedia has no page with this name.'}</p>
          </>
        )}
      </div>
      {saving && kind === 'word' && word && word.entries.length > 0 && <SaveWord word={text} meaning={word.entries[0]!.meanings.slice(0, 2).map((m) => m.replace(/\.$/, '')).join('; ')} lang={lang} to={saving} />}
      <p className="meta">
        {now?.url ? (
          <a href={now.url} target="_blank" rel="noreferrer noopener">
            From {site}
          </a>
        ) : (
          `From ${site}`
        )}
        . Only the text you picked is sent.
      </p>
    </div>
  );
}
