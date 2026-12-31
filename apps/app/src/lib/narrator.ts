import type { Sentence, SpeechSource } from './voice';
import { Speaker } from './voice';

/**
 * A book's own narration (EPUB media overlays): the publisher recorded a voice, and a SMIL file says which words belong
 * to which seconds. Played like any other voice, so the same bar, sleep timer and lock screen work.
 */
export interface Clip {
  /** Where the words are: a file of the book, and the id of an element in it. */
  text: string;
  audio: string;
  begin: number;
  /** Infinity: to the end of the recording. */
  end: number;
}
interface Narrated extends Sentence {
  clip: Clip;
}

/** "1:02:03.5", "02:03", "12.5s", "7ms", "3min" in seconds. */
export function clock(s: string | null): number | null {
  if (!s?.trim()) return null;
  const parts = s.trim().replace(/^npt=/, '').split(':');
  if (parts.length > 1) return parts.reduce((t, p) => t * 60 + Number(p), 0);
  const m = /^([\d.]+)(h|min|ms|s)?$/.exec(parts[0]!);
  return m ? Number(m[1]) * ({ h: 3600, min: 60, ms: 0.001, s: 1 }[m[2] ?? 's'] ?? 1) : null;
}

/** An address inside the book, from the file that names it. */
export function within(href: string, from: string): string {
  const [path, hash] = href.split('#');
  const u = path ? decodeURI(new URL(path, `https://book/${encodeURI(from)}`).pathname.slice(1)) : from;
  return hash === undefined ? u : `${u}#${hash}`;
}

export function clipsOf(smil: Document, from: string): Clip[] {
  return [...smil.getElementsByTagNameNS('*', 'par')].flatMap((par) => {
    const child = (name: string) => [...par.children].find((x) => x.localName === name);
    const text = child('text')?.getAttribute('src');
    const audio = child('audio');
    const src = audio?.getAttribute('src');
    if (!text || !audio || !src) return [];
    const begin = clock(audio.getAttribute('clipBegin')) ?? 0;
    return [{ text: within(text, from), audio: within(src, from), begin, end: clock(audio.getAttribute('clipEnd')) ?? Infinity }];
  });
}

export const isNarrated = (book: FoliateBook) => Boolean(book.loadText && book.loadBlob && book.sections?.some((s) => s.mediaOverlay));

/** Reads from the page on screen on. `at` says where that is, and `show` brings a chapter's words up. */
export function narration(book: FoliateBook, at: () => { index: number; range: Range | null } | null, show: (index: number) => Promise<Document | null>, mark: (range: Range) => void): SpeechSource {
  const sections = book.sections ?? [];
  let index = -1;
  const load = async (i: number, doc: Document | null, from: Range | null): Promise<Narrated[]> => {
    const section = sections[i]!;
    const smil = await book.loadText!(section.mediaOverlay!.href);
    if (!smil || !doc) return [];
    index = i;
    return clipsOf(new DOMParser().parseFromString(smil, 'application/xml'), section.mediaOverlay!.href)
      .filter((c) => c.text.split('#')[0] === section.id)
      .flatMap((clip) => {
        const el = doc.getElementById(decodeURIComponent(clip.text.split('#')[1] ?? ''));
        // Before the page being read.
        if (!el || (from && from.comparePoint(el, el.childNodes.length) < 0)) return [];
        return [
          {
            text: el.textContent ?? '',
            clip,
            onStart: () => {
              const r = doc.createRange();
              r.selectNodeContents(el);
              mark(r);
            },
          },
        ];
      });
  };
  const following = async (i: number): Promise<Narrated[] | null> => {
    for (let n = i; n < sections.length; n++) {
      if (!sections[n]!.mediaOverlay) continue;
      const found = await load(n, await show(n), null);
      if (found.length) return found;
    }
    return null;
  };
  return {
    chapterEnds: true,
    async start() {
      const here = at();
      if (!here) return null;
      if (sections[here.index]?.mediaOverlay) {
        const found = await load(here.index, here.range?.startContainer.ownerDocument ?? null, here.range);
        if (found.length) return found;
      }
      return following(here.index + 1);
    },
    next: () => following(index + 1),
  };
}

const TYPES: Record<string, string> = { mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav' };

/** Plays the recording clip by clip. Clips that follow on play through without a break. */
export class Narrator extends Speaker {
  private audio = new Audio();
  private loaded: { src: string; url: string } | null = null;

  constructor(
    source: SpeechSource,
    onState: (playing: boolean) => void,
    onError: (message: string) => void,
    private loadBlob: (href: string) => Promise<Blob | null>,
  ) {
    super(source, onState, onError);
  }

  /** The speed changes under way; there is no other voice to start again with. */
  override restartSentence() {
    this.audio.playbackRate = this.rate;
  }

  private async open(src: string, gen: number) {
    if (this.loaded?.src === src) return;
    const blob = await this.loadBlob(src);
    if (gen !== this.gen) return;
    if (!blob) throw new Error("The narrator's recording is missing from this book.");
    this.forget();
    const url = URL.createObjectURL(new Blob([blob], { type: TYPES[src.split('.').pop()!.toLowerCase()] ?? blob.type }));
    this.loaded = { src, url };
    this.audio.src = url;
  }

  protected override async utter(s: Sentence, gen: number): Promise<void> {
    const { audio: src, begin, end } = (s as Narrated).clip;
    await this.open(src, gen);
    if (gen !== this.gen) return;
    const a = this.audio;
    await new Promise<void>((resolve, reject) => {
      let timer = 0;
      const over = (then: () => void) => {
        clearInterval(timer);
        a.onended = a.onerror = null;
        then();
      };
      a.onended = () => over(resolve);
      a.onerror = () => over(() => reject(new Error("The narrator's recording can't be played here.")));
      timer = window.setInterval(() => {
        if (gen !== this.gen) over(resolve);
        else if (!a.seeking && a.currentTime >= end) over(resolve);
      }, 50);
      // Already there when the last clip ran into this one.
      if (a.paused || a.currentTime < begin - 0.3 || a.currentTime > Math.max(begin + 0.3, Math.min(end, begin + 2))) a.currentTime = begin;
      a.playbackRate = this.rate;
      s.onStart?.();
      if (a.paused) a.play().catch(() => over(() => reject(new Error('Tap play to start listening.'))));
    });
  }

  protected override stop() {
    this.audio.pause();
  }

  override pause() {
    super.pause();
    this.audio.pause();
  }

  private forget() {
    if (this.loaded) URL.revokeObjectURL(this.loaded.url);
    this.loaded = null;
  }

  override destroy() {
    super.destroy();
    this.forget();
  }
}
