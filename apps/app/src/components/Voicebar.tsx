import { setAloud } from '../lib/clock';
import { useEffect, useRef, useState } from 'react';
import { Cover } from './Cover';
import { NextIcon, PauseIcon, PlayIcon, PrevIcon } from '../icons';
import type { OpenedBook } from '../lib/books';
import { getTts, listCloudVoices, type TtsState } from '../lib/library';
import { useLockScreen } from '../lib/lockscreen';
import { Narrator } from '../lib/narrator';
import { CloudSpeaker, Speaker, speechAvailable, voicesFor, type SpeechSource } from '../lib/voice';

const NARRATOR = 'book:narrator';
const RATES = [0.8, 1, 1.2, 1.5, 2];

/**
 * Voiceover controls: previous and next sentence, play, speed, voice and a sleep timer. Device voices are free and
 * private. On Plus, cloud voices appear in the same list; the first time one is used in a book, the reader is asked,
 * because the text being read is sent to the voice provider.
 */
export function Voicebar({ source, narrator, lang, chapters, book, place, auto }: { source: SpeechSource; /** The book's own recording. It is the first choice when there is one. */ narrator?: { source: SpeechSource; loadBlob: (href: string) => Promise<Blob | null> }; lang: string | null; chapters: boolean; book: OpenedBook; place: string; auto?: boolean }) {
  const bookId = book.id;
  const [playing, setPlaying] = useState(false);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(() => voicesFor(lang));
  const [cloud, setCloud] = useState<{ state: TtsState; voices: { id: string; name: string }[] } | null>(null);
  const consentKey = `db-cloud-ok-${bookId}`;
  // A cloud voice belongs to the service it came from, and is used in a book only once the reader has agreed there.
  const [voiceName, setVoiceName] = useState(() => {
    if (narrator && !localStorage.getItem(`db-not-narrator-${bookId}`)) return NARRATOR;
    const kept = localStorage.getItem('db-voice') ?? '';
    const from = localStorage.getItem('db-voice-from');
    return kept.startsWith('cloud:') && (!from || localStorage.getItem(consentKey) !== from) ? '' : kept;
  });
  const [rate, setRate] = useState(() => Number(localStorage.getItem('db-rate')) || 1);
  const [sleep, setSleep] = useState('off');
  const [left, setLeft] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const speaker = useRef<Speaker | null>(null);
  const isNarrator = Boolean(narrator) && voiceName === NARRATOR;
  const isCloud = voiceName.startsWith('cloud:');

  // Cloud voices, when this reader has them.
  useEffect(() => {
    let live = true;
    void getTts()
      .then(async (state) => {
        if (!state.allowed) return;
        const list = await listCloudVoices(lang ?? navigator.language);
        if (!live) return;
        setCloud({ state, voices: list });
        const tag = state.service?.tag;
        const kept = localStorage.getItem('db-voice') ?? '';
        if (!kept.startsWith('cloud:') || !list.some((v) => `cloud:${v.id}` === kept)) return setVoiceName((v) => (v.startsWith('cloud:') ? '' : v));
        // Another service since, or a book they were not asked about yet: ask, and read with the device voice meanwhile.
        if (narrator && !localStorage.getItem(`db-not-narrator-${bookId}`)) return;
        if (localStorage.getItem(consentKey) === tag) return setVoiceName(kept);
        setVoiceName('');
        setAsking(kept);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang]);

  // One speaker per source and engine.
  useEffect(() => {
    const s = isNarrator ? new Narrator(narrator!.source, setPlaying, setNotice, narrator!.loadBlob) : isCloud ? new CloudSpeaker(source, setPlaying, setNotice) : new Speaker(source, setPlaying, setNotice);
    const on = speaker.current?.playing;
    speaker.current = s;
    if (on) void s.play(); // Another voice picked while reading: carry on with it.
    return () => s.destroy();
  }, [source, narrator, isNarrator, isCloud]);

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
    localStorage.setItem('db-rate', String(rate));
    if (s instanceof Narrator) return s.restartSentence();
    if (s instanceof CloudSpeaker) {
      s.cloudVoice = voiceName.slice(6);
      s.service = localStorage.getItem(consentKey) ?? '';
    } else s.voice = voices.find((v) => v.name === voiceName) ?? voices.find((v) => v.default) ?? voices[0] ?? null;
    s.restartSentence();
  }, [rate, voiceName, voices, isCloud, isNarrator]);

  // A saved cloud voice that this reader no longer has falls back to the device voice.
  useEffect(() => {
    if (isCloud && cloud === null) {
      const t = setTimeout(() => setVoiceName((v) => (v.startsWith('cloud:') ? '' : v)), 2500);
      return () => clearTimeout(t);
    }
  }, [isCloud, cloud]);

  // Opened with "Listen": start at once. Only when the bar opens, not when the voice or text source changes later.
  useEffect(() => {
    if (!auto) return;
    const t = setTimeout(() => void speaker.current?.play(), 150);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setAloud(playing);
    return () => setAloud(false);
  }, [playing]);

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

  const tag = cloud?.state.service?.tag ?? '';
  /** The reader's own choice, remembered for other books. */
  function use(v: string) {
    if (v !== NARRATOR) localStorage.setItem('db-voice', v);
    if (v.startsWith('cloud:')) localStorage.setItem('db-voice-from', tag);
    setVoiceName(v);
  }
  function pickVoice(v: string) {
    setNotice(null);
    // Remembered for this book only; other books keep the reader's usual voice.
    if (narrator) v === NARRATOR ? localStorage.removeItem(`db-not-narrator-${bookId}`) : localStorage.setItem(`db-not-narrator-${bookId}`, '1');
    if (v.startsWith('cloud:') && localStorage.getItem(consentKey) !== tag) return setAsking(v);
    setAsking(null);
    use(v);
  }

  useLockScreen({
    title: place || book.title,
    artist: place ? book.title : book.authors,
    cover: book.hasCover ? `/api/books/${book.id}/cover` : null,
    playing,
    quiet: !isCloud && !isNarrator,
    play: () => void speaker.current?.play(),
    pause: () => speaker.current?.pause(),
    skip: (by) => speaker.current?.skip(by),
  });

  if (!speechAvailable() && !cloud && !narrator) {
    return (
      <div className="vbar" role="region" aria-label="Voiceover">
        <span className="vt">This browser has no voices for reading aloud.</span>
      </div>
    );
  }

  const s = speaker.current;
  const status =
    left !== null ? `Stops in ${Math.ceil(left / 60)} min` : isNarrator ? "The book's own narrator" : playing ? 'Reading aloud' : isCloud && cloud ? `${Math.max(0, Math.round((cloud.state.cap - cloud.state.used) / 1000))}k characters left` : 'Paused';
  return (
    <div className="vwrap">
      {asking && (
        <div className="vask" role="alertdialog" aria-labelledby="va-t">
          <p id="va-t">
            Cloud voices send the text being read aloud to {cloud?.state.service?.name ?? 'the voice service'}{cloud?.state.service?.own && ', run by the people behind this digibook,'} to make the audio. The book file never leaves digibook. Use cloud voices
            for this book?
          </p>
          <div className="acts tight">
            <button
              className="btn pri"
              type="button"
              onClick={() => {
                localStorage.setItem(consentKey, tag);
                use(asking);
                setAsking(null);
              }}
            >
              Use cloud voice
            </button>
            <button className="btn line" type="button" onClick={() => ((localStorage.getItem('db-voice') ?? '').startsWith('cloud:') && use(''), setAsking(null))}>
              Keep device voice
            </button>
          </div>
        </div>
      )}
      {notice && (
        <p className="vnote" role="status">
          {notice}
        </p>
      )}
      <div className="vbar" role="region" aria-label="Voiceover">
        <div className="vhead">
          <Cover book={book} ribbon={false} />
          <div>
            <b>{place || book.title}</b>
            <span>{status}</span>
          </div>
        </div>
        <button className="icon" type="button" aria-label="Previous sentence" onClick={() => s?.skip(-1)}>
          <PrevIcon />
        </button>
        <button className="play" type="button" aria-label={playing ? 'Pause' : 'Play'} onClick={() => (setNotice(null), playing ? s?.pause() : void s?.play())}>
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
        <select id="voice" value={voiceName} onChange={(e) => pickVoice(e.target.value)}>
          {narrator && <option value={NARRATOR}>The book&apos;s narrator</option>}
          <option value="">Device voice</option>
          <optgroup label="On this device">
            {voices.map((v) => (
              <option key={v.voiceURI} value={v.name}>
                {v.name}
              </option>
            ))}
          </optgroup>
          {cloud && cloud.voices.length > 0 && (
            <optgroup label="Cloud voices (Plus)">
              {cloud.voices.map((v) => (
                <option key={v.id} value={`cloud:${v.id}`}>
                  {v.name}
                </option>
              ))}
            </optgroup>
          )}
        </select>
        <label className="sr" htmlFor="sleep">
          Sleep timer
        </label>
        <select id="sleep" value={sleep} onChange={(e) => setSleep(e.target.value)}>
          <option value="off">No sleep timer</option>
          <option value="15">15 minutes</option>
          <option value="30">30 minutes</option>
          {chapters && <option value="chapter">End of chapter</option>}
        </select>
      </div>
    </div>
  );
}
