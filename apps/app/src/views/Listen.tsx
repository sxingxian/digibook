import { ApiError } from '@digibook/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Me } from '../App';
import { BookDialog } from '../components/BookDialog';
import { Progress } from '../components/Bits';
import { Cover } from '../components/Cover';
import { Lines } from '../components/Waiting';
import { AheadIcon, BackIcon, CloseIcon, ContentsIcon, InfoIcon, NextIcon, PauseIcon, PlayIcon, PrevIcon, ReadingIcon, RewindIcon, SleepIcon } from '../icons';
import { sameChapter } from '../lib/audio';
import { saveProgress, type Book } from '../lib/books';
import { useClock } from '../lib/clock';
import { openAudio, type OpenedAudio } from '../lib/listen';
import { useLockScreen } from '../lib/lockscreen';
import { setRoom } from '../lib/room';
import { placeQuery, readPlace } from '../lib/swap';
import { go, link } from '../router';

const SPEEDS = [0.75, 0.9, 1, 1.1, 1.2, 1.3, 1.5, 1.75, 2, 2.5];
export function clock(s: number): string {
  const t = Math.max(0, Math.floor(s));
  const [h, m, x] = [Math.floor(t / 3600), Math.floor(t / 60) % 60, String(t % 60).padStart(2, '0')];
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
}

/** An audiobook: the chapter being heard, and the few things a hand looks for in the dark. */
export function Listen({ id, me, known }: { id: string; me: Me; known: Pick<Book, 'title' | 'authors' | 'format' | 'hasCover'> | null }) {
  const [open, setOpen] = useState<OpenedAudio | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(0);
  const audio = useRef<HTMLAudioElement>(null);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [drag, setDrag] = useState<number | null>(null);
  const [list, setList] = useState(false);
  const [details, setDetails] = useState(false);
  const [names, setNames] = useState<{ title: string; authors: string } | null>(null);
  const [rate, setRate] = useState(() => SPEEDS.find((s) => String(s) === localStorage.getItem('db-listen-rate')) ?? 1);
  /** When to stop: a time, or the end of the chapter. */
  const [sleep, setSleep] = useState('off');
  const stopAt = useRef<number | 'chapter' | null>(null);

  useEffect(() => {
    const leave = new AbortController();
    let mine: OpenedAudio | null = null;
    setFailed(null);
    setOpen(null);
    openAudio(id, me.id, setLoading, leave.signal).then(
      (o) => {
        if (leave.signal.aborted) return o.close();
        mine = o;
        void setRoom({ id, ...o.meta });
        const from = readPlace(location.search);
        const { chapters, duration } = o.meta.audio;
        let start = Number(o.meta.locator) || 0;
        if (from) {
          const i = sameChapter(from.chapter, chapters.map((c) => c.title));
          start = i < 0 ? from.of * duration : chapters[i]!.start + from.within * ((chapters[i + 1]?.start ?? duration) - chapters[i]!.start);
          history.replaceState(null, '', location.pathname);
        }
        // Finished: from the top.
        setAt(start >= duration - 2 ? 0 : start);
        setOpen(o);
      },
      (e) => !leave.signal.aborted && setFailed(e instanceof ApiError ? e.message : "This audiobook couldn't be opened. Try again in a moment."),
    );
    return () => {
      leave.abort();
      mine?.close();
    };
  }, [id, me.id, attempt]);

  const meta = open?.meta;
  const chapters = meta?.audio.chapters ?? [];
  const duration = meta?.audio.duration ?? 0;
  const now = drag ?? at;
  const index = Math.max(0, chapters.findLastIndex((c) => c.start <= at + 0.05));
  const start = chapters[index]?.start ?? 0;
  const end = chapters[index + 1]?.start ?? duration;
  const title = names?.title ?? meta?.title ?? known?.title ?? '';
  const chapter = chapters[index]?.title ?? '';

  const spot = useRef({ at: 0, duration: 0, saved: -1 });
  spot.current.at = at;
  spot.current.duration = duration;
  const save = useCallback(
    (leaving = false) => {
      const s = spot.current;
      if (!s.duration || Math.abs(s.at - s.saved) < 1) return;
      s.saved = s.at;
      void saveProgress(id, s.at.toFixed(1), Math.min(1, s.at / s.duration), leaving);
    },
    [id],
  );
  useEffect(() => {
    const hide = () => document.visibilityState === 'hidden' && save(true);
    document.addEventListener('visibilitychange', hide);
    addEventListener('pagehide', hide);
    const t = setInterval(() => save(), 15_000);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', hide);
      removeEventListener('pagehide', hide);
      save(true);
    };
  }, [save]);
  useClock(id, playing && me.readingPrefs.clock !== false);

  const seek = (to: number) => {
    const t = Math.min(Math.max(0, to), Math.max(0, duration - 0.5));
    if (audio.current) audio.current.currentTime = t;
    setAt(t);
  };
  const play = () => void audio.current?.play().catch(() => {});
  const pause = () => audio.current?.pause();
  const skip = (by: number) => {
    // Back goes to the start of this chapter first, as every player does.
    if (by < 0) return seek(at - start > 4 ? start : (chapters[index - 1]?.start ?? 0));
    if (chapters[index + 1]) seek(chapters[index + 1]!.start);
  };

  useEffect(() => {
    if (!audio.current) return;
    audio.current.playbackRate = audio.current.defaultPlaybackRate = rate;
    localStorage.setItem('db-listen-rate', String(rate));
  }, [rate, open]);
  useEffect(() => {
    stopAt.current = sleep === 'off' ? null : sleep === 'chapter' ? 'chapter' : Date.now() + Number(sleep) * 60_000;
  }, [sleep]);

  const heard = useRef(0);
  heard.current = index;
  const onTime = () => {
    const t = audio.current!.currentTime;
    const next = chapters[heard.current + 1]?.start ?? Infinity;
    // Checked as the sound goes on: a phone in a pocket slows timers down, not the audio.
    const over = stopAt.current === 'chapter' ? t >= next - 0.2 && t < next + 2 : stopAt.current !== null && Date.now() >= stopAt.current;
    if (over) {
      audio.current!.pause();
      setSleep('off');
    }
    setAt(t);
  };

  useLockScreen({
    title: chapter || title,
    artist: title,
    cover: known?.hasCover || meta?.hasCover ? `/api/books/${id}/cover` : null,
    playing,
    quiet: false,
    play,
    pause,
    skip,
    time: { at: at - start, length: end - start, rate, to: (t) => seek(start + t) },
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setList(false);
      if (!open || list || details || (e.target as HTMLElement).closest('input,select,button,a,textarea') || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === ' ') return e.preventDefault(), playing ? pause() : play();
      if (e.key === 'ArrowLeft') seek(at - 15);
      if (e.key === 'ArrowRight') seek(at + 30);
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  const book = { id, title, authors: names?.authors ?? meta?.authors ?? known?.authors ?? '', format: meta?.format ?? known?.format ?? ('m4b' as const), hasCover: meta?.hasCover ?? known?.hasCover ?? false, progress: null };
  const ebook = meta?.audio.ebookId;
  const inside = end > start ? (at - start) / (end - start) : 0;

  return (
    <div className="listen">
      <div className="rtop">
        <a className="icon" href="/" onClick={link} aria-label="Back">
          <BackIcon />
        </a>
        <span className="mid" />
        <button className="icon" type="button" aria-label="Book details" disabled={!open} onClick={() => setDetails(true)}>
          <InfoIcon />
        </button>
        <button className="icon" type="button" aria-label="Chapters" aria-expanded={list} disabled={!open} onClick={() => setList(!list)}>
          <ContentsIcon />
        </button>
      </div>
      <main className="player">
        <div className="art">
          <Cover book={book} ribbon={false} />
        </div>
        {failed ? (
          <div className="again" role="alert">
            <p>{failed}</p>
            <button className="btn pri" type="button" onClick={() => setAttempt(attempt + 1)}>
              Try again
            </button>
          </div>
        ) : !open ? (
          <div className="now">
            <h1>{title}</h1>
            {loading > 0 ? <Progress value={loading} label="Downloading" /> : <Lines n={2} label="Opening" />}
          </div>
        ) : (
          <>
            <div className="now">
              <h1>{chapter}</h1>
              {chapter !== title && <p className="meta">{title}</p>}
            </div>
            <div className="scrub">
              <input
                type="range"
                aria-label="Position in chapter"
                aria-valuetext={`${clock(now - start)} of ${clock(end - start)}`}
                min={0}
                max={Math.max(1, end - start)}
                step={1}
                value={Math.min(Math.max(0, now - start), end - start)}
                style={{ '--at': `${(Math.min(1, Math.max(0, (now - start) / (end - start || 1))) * 100).toFixed(2)}%` } as React.CSSProperties}
                onChange={(e) => setDrag(start + Number(e.target.value))}
                onPointerUp={() => drag !== null && (seek(drag), setDrag(null))}
                onKeyUp={() => drag !== null && (seek(drag), setDrag(null))}
                onBlur={() => drag !== null && (seek(drag), setDrag(null))}
              />
              <div className="meta">
                <span>{clock(now - start)}</span>
                <span>{clock(end - now)} left</span>
              </div>
            </div>
            <div className="keys">
              <button className="icon" type="button" aria-label="Previous chapter" onClick={() => skip(-1)}>
                <PrevIcon />
              </button>
              <button className="icon by" type="button" aria-label="Back 15 seconds" onClick={() => seek(at - 15)}>
                <RewindIcon />
                <span aria-hidden="true">15</span>
              </button>
              <button className="big" type="button" aria-label={playing ? 'Pause' : 'Play'} data-wait={(playing && waiting) || undefined} onClick={playing ? pause : play}>
                {playing ? <PauseIcon /> : <PlayIcon />}
              </button>
              <button className="icon by" type="button" aria-label="Forward 30 seconds" onClick={() => seek(at + 30)}>
                <AheadIcon />
                <span aria-hidden="true">30</span>
              </button>
              <button className="icon" type="button" aria-label="Next chapter" disabled={index >= chapters.length - 1} onClick={() => skip(1)}>
                <NextIcon />
              </button>
            </div>
            <div className="more">
              <label className="opt">
                <span aria-hidden="true">{rate}x</span>
                <select aria-label="Speed" value={rate} onChange={(e) => setRate(Number(e.target.value))}>
                  {SPEEDS.map((s) => (
                    <option key={s} value={s}>
                      {s}x
                    </option>
                  ))}
                </select>
              </label>
              <label className="opt" data-on={sleep !== 'off' || undefined}>
                <SleepIcon />
                {sleep !== 'off' && <span aria-hidden="true">{sleep === 'chapter' ? 'Chapter' : `${sleep} min`}</span>}
                <select aria-label="Sleep timer" value={sleep} onChange={(e) => setSleep(e.target.value)}>
                  <option value="off">No sleep timer</option>
                  <option value="chapter">End of chapter</option>
                  {[5, 15, 30, 45, 60].map((m) => (
                    <option key={m} value={m}>
                      {m} minutes
                    </option>
                  ))}
                </select>
              </label>
              {ebook ? (
                <a
                  className="icon"
                  href={`/read/${ebook}?${placeQuery({ chapter, within: inside, of: duration ? at / duration : 0 })}`}
                  aria-label="Read from here"
                  onClick={(e) => (pause(), save(), link(e))}
                >
                  <ReadingIcon />
                </a>
              ) : (
                <span className="icon" aria-hidden="true" />
              )}
            </div>
          </>
        )}
      </main>
      {open && (
        <audio
          ref={audio}
          src={open.src}
          preload="metadata"
          onLoadedMetadata={(e) => {
            if (Math.abs(e.currentTarget.currentTime - at) > 0.5) e.currentTarget.currentTime = at;
            e.currentTarget.playbackRate = rate;
          }}
          onPlay={() => setPlaying(true)}
          onPause={() => (setPlaying(false), save())}
          onWaiting={() => setWaiting(true)}
          onPlaying={() => setWaiting(false)}
          onTimeUpdate={onTime}
          onEnded={() => (setAt(duration), setPlaying(false), (spot.current.at = duration), save())}
          onError={() => (setPlaying(false), setFailed('The sound stopped. Check your connection, then try again.'))}
        />
      )}
      {list && open && (
        <nav className="pop drawer toc" aria-label="Chapters">
          <div className="sheethead">
            <h2>Chapters</h2>
            <button className="icon" type="button" aria-label="Close" onClick={() => setList(false)}>
              <CloseIcon />
            </button>
          </div>
          <div>
            {chapters.map((c, i) => (
              <button key={i} type="button" aria-current={i === index} ref={i === index ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined} onClick={() => (seek(c.start), setList(false), play())}>
                <span>{c.title}</span>
                <span className="tm">{clock((chapters[i + 1]?.start ?? duration) - c.start)}</span>
              </button>
            ))}
          </div>
        </nav>
      )}
      {details && meta && <BookDialog book={{ ...meta, id, title: book.title, authors: book.authors, progress: duration ? at / duration : 0 }} userId={me.id} family={me.features?.includes('family')} onClose={() => setDetails(false)} onSaved={(p) => setNames(p)} onDeleted={() => go('/library', true)} onLink={(ebookId) => setOpen({ ...open!, meta: { ...meta, audio: { ...meta.audio, ebookId } } })} />}
    </div>
  );
}
