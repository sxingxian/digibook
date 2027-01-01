import { api, ApiError } from '@digibook/ui';
import { useEffect, useState } from 'react';
import type { AiService } from '../App';
import { CloseIcon } from '../icons';
import type { Near } from '../lib/words';
import { Hear, SaveWord } from './SaveWord';
import { LANGUAGES, languageName, likelyLanguage } from '../lib/languages';

const MAX = 3000; // What the API takes at once.
const OPTIONS = LANGUAGES.map((l) => [l, languageName(l)] as const).sort((a, b) => a[1].localeCompare(b[1]));

/** The picked text in another language. The first time in a book, it asks before anything is sent. */
export function TranslateSheet({ service, text: selected, near, canSave, bookId, lang, onClose }: { service: AiService; text: string; near: Near; canSave?: boolean; bookId: string; lang: string | null; onClose: () => void }) {
  const [whole, setWhole] = useState(false);
  const text = whole ? near.paragraph : selected;
  // A word or a short phrase is worth keeping, a paragraph isn't.
  const short = !whole && selected.length <= 80 && selected.split(/\s+/).length <= 5;
  const consentKey = `db-translate-ok-${bookId}`;
  const [ok, setOk] = useState(() => localStorage.getItem(consentKey) === service.tag);
  const [to, setTo] = useState(() => {
    const kept = localStorage.getItem('db-translate-to');
    return kept && LANGUAGES.includes(kept) ? kept : likelyLanguage(navigator.languages, lang);
  });
  const [done, setDone] = useState<{ text: string; from: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const picked = text.slice(0, MAX);

  useEffect(() => {
    if (!ok) return;
    let live = true;
    setDone(null);
    setError(null);
    api<{ text: string; from: string | null }>('/translate', { method: 'POST', body: { text: picked, to, service: service.tag } }).then(
      (r) => live && setDone(r),
      (e) => live && setError(e instanceof ApiError ? e.message : 'That did not work. Try again.'),
    );
    return () => {
      live = false;
    };
  }, [ok, to, picked, service.tag]);

  return (
    <div className="pop low" role="dialog" aria-label="Translate">
      <div className="sheethead">
        {near.paragraph && near.paragraph !== selected ? (
          <div className="seg" role="group" aria-label="Translate">
            <button type="button" aria-pressed={!whole} onClick={() => setWhole(false)}>
              Selection
            </button>
            <button type="button" aria-pressed={whole} onClick={() => setWhole(true)}>
              Paragraph
            </button>
          </div>
        ) : (
          <h2>Translate</h2>
        )}
        <button className="icon" type="button" aria-label="Close" onClick={onClose}>
          <CloseIcon />
        </button>
      </div>
      {!ok && <p className="ask">Translating sends the words you pick to {service.name}{service.own && ', run by the people behind this digibook'}. The rest of the book stays encrypted. Use it for this book?</p>}
      <div className="into">
        <label htmlFor="into">Translate into</label>
        <select
          id="into"
          className="input"
          value={to}
          onChange={(e) => {
            localStorage.setItem('db-translate-to', e.target.value);
            setTo(e.target.value);
          }}
        >
          {OPTIONS.map(([code, name]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </select>
      </div>
      {ok ? (
        <>
          <div className="found words" aria-live="polite">
            {short && (
              <div className="wd1">
                <h2 lang={lang ?? undefined}>{selected}</h2>
                <Hear word={selected} lang={lang ?? done?.from ?? null} />
              </div>
            )}
            {error ? (
              <p>{error}</p>
            ) : done ? (
              <p className="said" lang={to} dir="auto">
                {done.text}
              </p>
            ) : (
              <div className="lines" role="status" aria-label="Translating">
                <span className="sk" />
                <span className="sk" />
                <span className="sk" />
              </div>
            )}
          </div>
          {canSave && short && done && <SaveWord key={`${to}${done.text}`} word={selected} meaning={done.text} lang={done.from ?? lang} to={{ bookId, near }} />}
          <p className="meta">
            {done?.from ? `From ${languageName(done.from)}, by ${service.name}.` : `By ${service.name}.`}
            {text.length > MAX && ' Only the first part of a long selection is translated.'}
          </p>
        </>
      ) : (
        <div className="acts">
          <button
            className="btn pri"
            type="button"
            onClick={() => {
              localStorage.setItem(consentKey, service.tag);
              setOk(true);
            }}
          >
            Translate
          </button>
          <button className="btn line" type="button" onClick={onClose}>
            Not now
          </button>
        </div>
      )}
    </div>
  );
}
