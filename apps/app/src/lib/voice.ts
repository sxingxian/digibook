/**
 * Device voiceover with the browser's own speech engine (Web Speech API): free, private (text stays on the device)
 * and offline where the system voices are. A book feeds it blocks of sentences; each sentence can mark its place on
 * the page as it starts.
 */
export interface Sentence {
  text: string;
  onStart?: () => void;
}
export interface SpeechSource {
  /** Sentences from where the reader is now. */
  start(): Promise<Sentence[] | null>;
  /** The next block of sentences, turning pages or chapters as needed. null at the end of the book. */
  next(): Promise<Sentence[] | null>;
  /** Called when a chapter or page ends, for the "end of chapter" sleep timer. */
  chapterEnds?: boolean;
}

export const speechAvailable = () => typeof window !== 'undefined' && 'speechSynthesis' in window;

export function voicesFor(lang: string | null): SpeechSynthesisVoice[] {
  if (!speechAvailable()) return [];
  const all = speechSynthesis.getVoices();
  const base = (lang ?? navigator.language).split('-')[0]!.toLowerCase();
  const matching = all.filter((v) => v.lang.toLowerCase().startsWith(base));
  return matching.length ? matching : all;
}

/** Splits text into sentences with the browser's segmenter. */
export function sentences(text: string, lang?: string | null): string[] {
  const seg = new Intl.Segmenter(lang ?? undefined, { granularity: 'sentence' });
  return [...seg.segment(text.replace(/\s+/g, ' '))].map((s) => s.segment.trim()).filter((s) => /[\p{L}\p{N}]/u.test(s));
}

export class Speaker {
  private block: Sentence[] = [];
  private i = 0;
  private gen = 0;
  playing = false;
  rate = 1;
  voice: SpeechSynthesisVoice | null = null;
  stopAtChapterEnd = false;

  constructor(
    private source: SpeechSource,
    private onState: (playing: boolean) => void,
  ) {}

  async play(fromStart = true) {
    if (fromStart || !this.block.length) {
      this.block = (await this.source.start()) ?? [];
      this.i = 0;
    }
    this.playing = true;
    this.onState(true);
    this.speak();
  }

  pause() {
    this.gen++;
    speechSynthesis.cancel();
    this.playing = false;
    this.onState(false);
  }

  skip(delta: number) {
    this.i = Math.max(0, this.i + delta);
    if (this.playing) {
      this.gen++;
      speechSynthesis.cancel();
      this.speak();
    }
  }

  /** Apply a new rate or voice from the next sentence on. */
  restartSentence() {
    if (this.playing) this.skip(0);
  }

  private async speak() {
    const gen = ++this.gen;
    while (this.i >= this.block.length) {
      if (this.stopAtChapterEnd) {
        this.stopAtChapterEnd = false;
        return this.pause();
      }
      const next = await this.source.next();
      if (gen !== this.gen) return;
      if (!next) return this.pause();
      this.block = next;
      this.i = 0;
    }
    const s = this.block[this.i]!;
    const u = new SpeechSynthesisUtterance(s.text);
    u.rate = this.rate;
    if (this.voice) {
      u.voice = this.voice;
      u.lang = this.voice.lang;
    }
    u.onstart = () => gen === this.gen && s.onStart?.();
    u.onend = () => {
      if (gen !== this.gen) return;
      this.i++;
      void this.speak();
    };
    u.onerror = (e) => {
      if (gen !== this.gen || e.error === 'interrupted' || e.error === 'canceled') return;
      this.pause();
    };
    speechSynthesis.speak(u);
  }

  destroy() {
    this.gen++;
    if (speechAvailable()) speechSynthesis.cancel();
  }
}
