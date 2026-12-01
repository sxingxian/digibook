import { useEffect, useRef, useState } from 'react';
import { NextIcon, PauseIcon, PlayIcon, PrevIcon } from '../icons';
import { Speaker, speechAvailable, voicesFor, type SpeechSource } from '../lib/voice';

const RATES = [0.8, 1, 1.2, 1.5, 2];

/** Voiceover controls: previous and next sentence, play, speed, device voice and a sleep timer. */
export function Voicebar({ source, lang, chapters }: { source: SpeechSource; lang: string | null; chapters: boolean }) {
  const [playing, setPlaying] = useState(false);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(() => voicesFor(lang));
  const [voiceName, setVoiceName] = useState(() => localStorage.getItem('db-voice') ?? '');
  const [rate, setRate] = useState(() => Number(localStorage.getItem('db-rate')) || 1);
  const [sleep, setSleep] = useState('off');
  const [left, setLeft] = useState<number | null>(null);
  const speaker = useRef<Speaker | null>(null);

  useEffect(() => {
    const s = new Speaker(source, setPlaying);
    speaker.current = s;
    return () => s.destroy();
  }, [source]);

  useEffect(() => {
    if (!speechAvailable()) return;
    const load = () => setVoices(voicesFor(lang));
    speechSynthesis.addEventListener('voiceschanged', load);
    return () => speechSynthesis.removeEventListener('voiceschanged', load);
  }, [lang]);

  useEffect(() => {
    const s = speaker.current;
    if (!s) return;
    s.rate = rate;
    s.voice = voices.find((v) => v.name === voiceName) ?? voices.find((v) => v.default) ?? voices[0] ?? null;
    localStorage.setItem('db-rate', String(rate));
    localStorage.setItem('db-voice', voiceName);
    s.restartSentence();
  }, [rate, voiceName, voices]);

  // Sleep timer: minutes count down while playing; "chapter" stops at the end of the current chapter.
  useEffect(() => {
    const s = speaker.current;
    if (!s) return;
    s.stopAtChapterEnd = sleep === 'chapter';
    setLeft(sleep === '15' || sleep === '30' ? Number(sleep) * 60 : null);
  }, [sleep]);
  useEffect(() => {
    if (left === null || !playing) return;
    if (left <= 0) {
      speaker.current?.pause();
      setSleep('off');
      return;
    }
    const t = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(t);
  }, [left, playing]);

  if (!speechAvailable()) {
    return (
      <div className="vbar" role="region" aria-label="Voiceover">
        <span className="vt">This browser has no voices for reading aloud.</span>
      </div>
    );
  }

  const s = speaker.current;
  return (
    <div className="vbar" role="region" aria-label="Voiceover">
      <button className="icon" type="button" aria-label="Previous sentence" onClick={() => s?.skip(-1)}>
        <PrevIcon />
      </button>
      <button className="play" type="button" aria-label={playing ? 'Pause' : 'Play'} onClick={() => (playing ? s?.pause() : void s?.play())}>
        {playing ? <PauseIcon /> : <PlayIcon />}
      </button>
      <button className="icon" type="button" aria-label="Next sentence" onClick={() => s?.skip(1)}>
        <NextIcon />
      </button>
      <button className="rate" type="button" aria-label={`Speed ${rate} times`} onClick={() => setRate(RATES[(RATES.indexOf(rate) + 1) % RATES.length]!)}>
        {rate}x
      </button>
      <label className="sr" htmlFor="voice">
        Voice
      </label>
      <select id="voice" value={voiceName} onChange={(e) => setVoiceName(e.target.value)}>
        <option value="">Device voice</option>
        {voices.map((v) => (
          <option key={v.voiceURI} value={v.name}>
            {v.name}
          </option>
        ))}
      </select>
      <label className="sr" htmlFor="sleep">
        Sleep timer
      </label>
      <select id="sleep" className="hidesm" value={sleep} onChange={(e) => setSleep(e.target.value)}>
        <option value="off">No sleep timer</option>
        <option value="15">15 minutes</option>
        <option value="30">30 minutes</option>
        {chapters && <option value="chapter">End of chapter</option>}
      </select>
      <span className="sp" />
      <span className="vt hidesm">{left !== null ? `${Math.ceil(left / 60)} min left` : playing ? 'Reading' : 'Paused'}</span>
    </div>
  );
}
