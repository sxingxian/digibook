import { ApiError, Spin } from '@digibook/ui';
import { useEffect, useState } from 'react';
import { CheckIcon, PlusIcon, SpeakerIcon } from '../icons';
import { speechAvailable, voicesFor } from '../lib/voice';
import { saveWord, type Near } from '../lib/words';

/** What a sheet over the page needs to save a word. Left out where saving words is not switched on. */
export interface Saving {
  bookId: string;
  near: Near;
}

export function SaveWord({ word, meaning, lang, to }: { word: string; meaning: string; lang: string | null; to: Saving }) {
  const [state, setState] = useState<'idle' | 'busy' | 'saved'>('idle');
  const [error, setError] = useState<string | null>(null);
  const save = () => {
    setState('busy');
    setError(null);
    saveWord({ bookId: to.bookId, word: word.slice(0, 120), meaning: meaning.slice(0, 600), sentence: to.near.sentence.slice(0, 700), language: lang }).then(
      () => setState('saved'),
      (e) => (setState('idle'), setError(e instanceof ApiError ? e.message : 'Not saved. Try again.')),
    );
  };
  return (
    <div className="saveword">
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button className="btn pri" type="button" disabled={state !== 'idle'} onClick={save}>
        {state === 'busy' ? <Spin /> : state === 'saved' ? <CheckIcon /> : <PlusIcon />}
        <span aria-live="polite">{state === 'saved' ? 'Saved to Words' : 'Save word'}</span>
      </button>
    </div>
  );
}

/** Says a word with one of the device's own voices. */
export function Hear({ word, lang }: { word: string; lang: string | null }) {
  useEffect(() => () => void (speechAvailable() && speechSynthesis.cancel()), []);
  if (!speechAvailable()) return null;
  return (
    <button
      className="icon"
      type="button"
      aria-label={`Hear ${word}`}
      onClick={() => {
        speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(word);
        if (lang) u.lang = lang;
        const voice = voicesFor(lang)[0];
        if (voice) u.voice = voice;
        speechSynthesis.speak(u);
      }}
    >
      <SpeakerIcon />
    </button>
  );
}
