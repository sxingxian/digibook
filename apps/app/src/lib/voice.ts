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

/**
 * Reads a source aloud sentence by sentence. The engine is the device's own voices (Web Speech API) or, on Plus, a
 * cloud voice (CloudSpeaker). A generation counter makes sure a paused or skipped sentence never calls back late.
 */
export class Speaker {
  protected block: Sentence[] = [];
  protected i = 0;
  protected gen = 0;
  playing = false;
  rate = 1;
  voice: SpeechSynthesisVoice | null = null;
  stopAtChapterEnd = false;

  constructor(
    protected source: SpeechSource,
    protected onState: (playing: boolean) => void,
    protected onError: (message: string) => void = () => {},
  ) {}

  async play(fromStart = true) {
    if (fromStart || !this.block.length) {
      this.block = (await this.source.start()) ?? [];
      this.i = 0;
    }
    this.playing = true;
    this.onState(true);
    void this.speak();
  }

  pause() {
    this.gen++;
    this.stop();
    this.playing = false;
    this.onState(false);
  }

  skip(delta: number) {
    this.i = Math.max(0, this.i + delta);
    if (this.playing) {
      this.gen++;
      this.stop();
      void this.speak();
    }
  }

  /** Apply a new rate or voice from the current sentence on. */
  restartSentence() {
    if (this.playing) this.skip(0);
  }

  private async speak() {
    const gen = ++this.gen;
    for (;;) {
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
      try {
        await this.utter(this.block[this.i]!, gen);
      } catch (err) {
        if (gen !== this.gen) return;
        this.onError(err instanceof Error ? err.message : 'Reading aloud stopped.');
        return this.pause();
      }
      if (gen !== this.gen) return;
      this.i++;
    }
  }

  /** Speaks one sentence; resolves when it ends. */
  protected utter(s: Sentence, gen: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const u = new SpeechSynthesisUtterance(s.text);
      u.rate = this.rate;
      if (this.voice) {
        u.voice = this.voice;
        u.lang = this.voice.lang;
      }
      u.onstart = () => gen === this.gen && s.onStart?.();
      u.onend = () => resolve();
      u.onerror = (e) => (e.error === 'interrupted' || e.error === 'canceled' ? resolve() : reject(new Error('This voice stopped. Try another voice.')));
      speechSynthesis.speak(u);
    });
  }

  protected stop() {
    if (speechAvailable()) speechSynthesis.cancel();
  }

  destroy() {
    this.gen++;
    this.stop();
  }
}

/**
 * Plus: natural cloud voices. Each sentence is turned into audio by the API (which counts characters against the
 * monthly allowance), and the next one is fetched while this one plays. Speed changes use the player, so they cost
 * nothing extra.
 */
export class CloudSpeaker extends Speaker {
  private audio = new Audio();
  private cache = new Map<string, Promise<string>>();
  cloudVoice = '';
  /** The service the reader agreed to. */
  service = '';

  private fetchAudio(text: string): Promise<string> {
    const key = `${this.cloudVoice}|${text}`;
    let p = this.cache.get(key);
    if (!p) {
      p = fetch('/api/tts', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: text.slice(0, 1500), voice: this.cloudVoice, service: this.service }) }).then(
        async (res) => {
          if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { message?: string }).message ?? 'The cloud voice did not answer.');
          return URL.createObjectURL(await res.blob());
        },
      );
      p.catch(() => this.cache.delete(key));
      this.cache.set(key, p);
      // Keep memory in check: forget the oldest audio.
      if (this.cache.size > 12) {
        const [oldest] = this.cache.keys();
        void this.cache.get(oldest!)?.then((u) => URL.revokeObjectURL(u), () => {});
        this.cache.delete(oldest!);
      }
    }
    return p;
  }

  protected override async utter(s: Sentence, gen: number): Promise<void> {
    const url = await this.fetchAudio(s.text);
    if (gen !== this.gen) return;
    const next = this.block[this.i + 1];
    if (next) void this.fetchAudio(next.text).catch(() => {});
    await new Promise<void>((resolve, reject) => {
      const a = this.audio;
      a.src = url;
      a.playbackRate = this.rate;
      a.onplay = () => gen === this.gen && s.onStart?.();
      a.onended = () => resolve();
      a.onpause = () => gen !== this.gen && resolve();
      a.onerror = () => reject(new Error('The cloud voice could not be played.'));
      a.play().catch(() => reject(new Error('Tap play to start reading aloud.')));
    });
  }

  protected override stop() {
    this.audio.pause();
  }

  override destroy() {
    super.destroy();
    for (const p of this.cache.values()) void p.then((u) => URL.revokeObjectURL(u), () => {});
    this.cache.clear();
  }
}
