import { useEffect, useMemo, useRef, useState } from 'react';
import literata from '@fontsource-variable/literata/files/literata-latin-wght-normal.woff2?url';
import inter from '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url';
import { Voicebar } from '../components/Voicebar';
import { BackIcon, ContentsIcon, HeadphonesIcon, InfoIcon, TypeIcon } from '../icons';
import type { OpenedBook } from '../lib/books';
import { useProgressSaver } from '../lib/progress';
import { stripScripts } from '../lib/sanitize';
import { sentences, type Sentence, type SpeechSource } from '../lib/voice';
import { link } from '../router';

type Theme = 'paper' | 'sepia' | 'night' | 'black';
interface Prefs {
  theme: Theme;
  size: number;
  spacing: number;
  font: 'book' | 'literata' | 'inter';
  flow: 'paginated' | 'scrolled';
}
const DEFAULTS: Prefs = { theme: 'paper', size: 19, spacing: 1.6, font: 'book', flow: 'paginated' };
const THEMES: [Theme, string, string, string][] = [
  ['paper', 'Paper', '#FAFAF7', '#1d1d22'],
  ['sepia', 'Sepia', '#F3EAD8', '#3b2f22'],
  ['night', 'Night', '#14161D', '#D9D8E0'],
  ['black', 'Black', '#000000', '#C9C8D0'],
];

function loadPrefs(): Prefs {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem('db-reader') ?? '{}') as Partial<Prefs>) };
  } catch {
    return DEFAULTS;
  }
}

function bookCss(p: Prefs): string {
  const [, , bg, ink] = THEMES.find((t) => t[0] === p.theme)!;
  const dark = p.theme === 'night' || p.theme === 'black';
  const family = p.font === 'literata' ? 'Literata, Georgia, serif' : p.font === 'inter' ? 'Inter, system-ui, sans-serif' : '';
  return `
    @font-face { font-family: Literata; src: url("${new URL(literata, location.href)}") format("woff2"); font-weight: 200 900; font-display: swap; }
    @font-face { font-family: Inter; src: url("${new URL(inter, location.href)}") format("woff2"); font-weight: 100 900; font-display: swap; }
    html { color-scheme: ${dark ? 'dark' : 'light'}; background: ${bg}; color: ${ink}; font-size: ${p.size}px; }
    body { background: transparent !important; ${dark ? `color: ${ink} !important;` : ''} }
    ${dark ? `a:link { color: #9db0ff !important; } body * { background-color: transparent !important; color: inherit !important; }` : ''}
    p, li, blockquote, dd, div { line-height: ${p.spacing} !important; }
    ${family ? `body, p, li, blockquote, dd, div, span { font-family: ${family} !important; }` : ''}
    img, svg, video { max-width: 100%; height: auto; }
    ::selection { background: rgba(255, 85, 51, .28); }
  `;
}

interface View extends HTMLElement {
  book: FoliateBook & { metadata?: { language?: string | string[] } };
  renderer: HTMLElement & { setStyles(css: string): void; nextSection(): Promise<void>; getContents(): { doc: Document; index: number }[] };
  lastLocation: Relocate | null;
  tts: { start(): string | undefined; next(): string | undefined; from(range: Range): string | undefined; setMark(mark: string): void } | null;
  open(book: FoliateBook): Promise<void>;
  init(opts: { lastLocation?: string | null; showTextStart?: boolean }): Promise<void>;
  goTo(target: string | number): Promise<void>;
  goToFraction(f: number): Promise<void>;
  goLeft(): Promise<void>;
  goRight(): Promise<void>;
  initTTS(granularity?: string): Promise<void>;
  close(): void;
}
interface Relocate {
  fraction: number;
  cfi: string;
  range: Range;
  tocItem?: { label: string; href: string };
  section?: { current: number; total: number };
  location?: { current: number; total: number };
  time?: { section: number; total: number };
}

/** Turns foliate's SSML (one block, with a <mark> before each sentence) into sentences that mark their place. */
function ssmlSentences(ssml: string | undefined, view: View, lang: string | null): Sentence[] | null {
  if (!ssml) return null;
  const doc = new DOMParser().parseFromString(ssml, 'application/xml');
  const out: Sentence[] = [];
  let mark: string | null = null;
  let text = '';
  const flush = () => {
    const t = text.replace(/\s+/g, ' ').trim();
    if (t && /[\p{L}\p{N}]/u.test(t)) {
      const m = mark;
      // Long runs without marks are split so a single utterance never gets too long.
      for (const s of t.length > 400 ? sentences(t, lang) : [t]) out.push({ text: s, onStart: m ? () => view.tts?.setMark(m) : undefined });
    }
    text = '';
  };
  const walk = (n: Node) => {
    for (const c of n.childNodes) {
      if (c.nodeType === Node.TEXT_NODE) text += c.textContent ?? '';
      else if ((c as Element).localName === 'mark') {
        flush();
        mark = (c as Element).getAttribute('name');
      } else walk(c);
    }
  };
  walk(doc.documentElement);
  flush();
  return out;
}

export function EpubReader({ book, onInfo }: { book: OpenedBook; onInfo: () => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const viewRef = useRef<View | null>(null);
  const [prefs, setPrefs] = useState(loadPrefs);
  const [loc, setLoc] = useState<Relocate | null>(null);
  const [toc, setToc] = useState<FoliateTocItem[]>([]);
  const [panel, setPanel] = useState<'toc' | 'type' | null>(null);
  const [voice, setVoice] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = useProgressSaver(book.id);

  useEffect(() => {
    let cancelled = false;
    let view: View | null = null;
    (async () => {
      const { makeBook } = await import('foliate-js/view.js');
      const parsed = await makeBook(book.file);
      parsed.transformTarget?.addEventListener('data', (e) => {
        const d = (e as CustomEvent<{ data: unknown; type: string }>).detail;
        if (/html|xml/.test(d.type)) d.data = Promise.resolve(d.data).then((x) => (typeof x === 'string' ? stripScripts(x) : x));
      });
      if (cancelled) return;
      view = document.createElement('foliate-view') as View;
      viewRef.current = view;
      stage.current!.append(view);
      await view.open(parsed);
      view.renderer.setAttribute('flow', prefs.flow);
      view.renderer.setAttribute('max-inline-size', '720px');
      view.renderer.setAttribute('gap', '6%');
      view.renderer.setStyles(bookCss(prefs));
      view.addEventListener('relocate', (e) => {
        const d = (e as CustomEvent<Relocate>).detail;
        setLoc(d);
        save(d.cfi, d.fraction);
      });
      view.addEventListener('load', (e) => {
        const { doc } = (e as CustomEvent<{ doc: Document }>).detail;
        doc.addEventListener('keydown', onKey);
      });
      setToc(parsed.toc ?? []);
      await view.init({ lastLocation: book.locator, showTextStart: !book.locator });
    })().catch(() => !cancelled && setError("This book couldn't be opened. The file may be damaged."));
    const onKey = (e: KeyboardEvent) => {
      const v = viewRef.current;
      if (e.key === 'Escape') return setPanel(null);
      if (!v || (e.target as HTMLElement)?.closest?.('input, select, textarea')) return;
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') void v.goLeft();
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') void v.goRight();
    };
    addEventListener('keydown', onKey);
    return () => {
      cancelled = true;
      removeEventListener('keydown', onKey);
      view?.close();
      view?.remove();
      viewRef.current = null;
    };
    // The book is opened once; preference changes are applied below without reopening it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book]);

  useEffect(() => {
    localStorage.setItem('db-reader', JSON.stringify(prefs));
    const v = viewRef.current;
    if (!v?.renderer) return;
    v.renderer.setAttribute('flow', prefs.flow);
    v.renderer.setStyles(bookCss(prefs));
  }, [prefs]);

  const lang = useMemo(() => {
    const l = viewRef.current?.book?.metadata?.language ?? book.language;
    return (Array.isArray(l) ? l[0] : l) ?? null;
  }, [book.language, loc]);

  const speech = useMemo<SpeechSource>(
    () => ({
      chapterEnds: true,
      async start() {
        const v = viewRef.current;
        if (!v) return null;
        await v.initTTS('sentence');
        const range = v.lastLocation?.range;
        return ssmlSentences(range ? v.tts?.from(range) : v.tts?.start(), v, lang);
      },
      async next() {
        const v = viewRef.current;
        if (!v?.tts) return null;
        const more = v.tts.next();
        if (more) return ssmlSentences(more, v, lang);
        const before = v.lastLocation?.section?.current;
        await v.renderer.nextSection();
        if (v.lastLocation?.section?.current === before) return null;
        await v.initTTS('sentence');
        return ssmlSentences(v.tts?.start(), v, lang) ?? [];
      },
    }),
    [lang],
  );

  const set = (p: Partial<Prefs>) => setPrefs((x) => ({ ...x, ...p }));
  const pct = Math.round((loc?.fraction ?? book.progress ?? 0) * 100);
  const minutesLeft = loc?.time ? Math.round(loc.time.section) : null;

  return (
    <div className="reader" data-t={prefs.theme}>
      <div className="rtop">
        <a className="icon" href="/" onClick={link} aria-label="Back to library">
          <BackIcon />
        </a>
        <button className="icon" type="button" aria-label="Contents" aria-expanded={panel === 'toc'} onClick={() => setPanel(panel === 'toc' ? null : 'toc')}>
          <ContentsIcon />
        </button>
        <div className="mid">
          <b>{book.title}</b>
          {loc?.tocItem?.label ?? ''}
        </div>
        <button className="icon" type="button" aria-label="Read aloud" aria-pressed={voice} onClick={() => setVoice(!voice)}>
          <HeadphonesIcon />
        </button>
        <button className="icon" type="button" aria-label="Text and theme" aria-expanded={panel === 'type'} onClick={() => setPanel(panel === 'type' ? null : 'type')}>
          <TypeIcon />
        </button>
        <button className="icon" type="button" aria-label="Book details" onClick={onInfo}>
          <InfoIcon />
        </button>
      </div>

      <div className="stage" ref={stage} onClick={() => panel && setPanel(null)}>
        {error && <div className="status">{error}</div>}
      </div>

      {panel === 'toc' && (
        <nav className="pop left toc" aria-label="Contents">
          {toc.length === 0 && <p className="meta" style={{ padding: 10 }}>This book has no table of contents.</p>}
          <TocList
            items={toc}
            current={loc?.tocItem?.href}
            go={(href) => {
              void viewRef.current?.goTo(href);
              setPanel(null);
            }}
          />
        </nav>
      )}
      {panel === 'type' && (
        <div className="pop right" role="dialog" aria-label="Text and theme">
          <div className="row">
            <h4>Theme</h4>
            <div className="sw">
              {THEMES.map(([id, label, bg, ink]) => (
                <button key={id} type="button" aria-pressed={prefs.theme === id} style={{ background: bg, color: ink }} onClick={() => set({ theme: id })}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="row">
            <h4>
              <label htmlFor="fs">Text size</label>
            </h4>
            <input id="fs" type="range" min={14} max={30} step={1} value={prefs.size} onChange={(e) => set({ size: Number(e.target.value) })} />
          </div>
          <div className="row">
            <h4>
              <label htmlFor="lh">Line spacing</label>
            </h4>
            <input id="lh" type="range" min={1.2} max={2.2} step={0.1} value={prefs.spacing} onChange={(e) => set({ spacing: Number(e.target.value) })} />
          </div>
          <div className="row">
            <h4>Font</h4>
            <div className="seg" role="group" aria-label="Font">
              {(['book', 'literata', 'inter'] as const).map((f) => (
                <button key={f} type="button" aria-pressed={prefs.font === f} onClick={() => set({ font: f })}>
                  {f === 'book' ? 'Book' : f === 'literata' ? 'Literata' : 'Inter'}
                </button>
              ))}
            </div>
          </div>
          <div className="row">
            <h4>Layout</h4>
            <div className="seg" role="group" aria-label="Layout">
              <button type="button" aria-pressed={prefs.flow === 'paginated'} onClick={() => set({ flow: 'paginated' })}>
                Pages
              </button>
              <button type="button" aria-pressed={prefs.flow === 'scrolled'} onClick={() => set({ flow: 'scrolled' })}>
                Scroll
              </button>
            </div>
          </div>
        </div>
      )}

      {voice && <Voicebar source={speech} lang={lang} chapters />}
      <div className="rfoot">
        <span>{pct}%</span>
        <input
          type="range"
          aria-label="Position in book"
          min={0}
          max={1}
          step={0.001}
          value={loc?.fraction ?? 0}
          onChange={(e) => void viewRef.current?.goToFraction(Number(e.target.value))}
        />
        <span>{minutesLeft !== null ? `${minutesLeft} min left in chapter` : ''}</span>
      </div>
    </div>
  );
}

function TocList({ items, current, go, depth = 0 }: { items: FoliateTocItem[]; current?: string; go: (href: string) => void; depth?: number }) {
  return (
    <>
      {items.map((t, i) => (
        <div key={`${t.href}-${i}`}>
          <button type="button" className={depth ? `sub${Math.min(depth, 2)}` : undefined} aria-current={t.href === current} onClick={() => go(t.href)}>
            {t.label.trim()}
          </button>
          {t.subitems && depth < 2 && <TocList items={t.subitems} current={current} go={go} depth={depth + 1} />}
        </div>
      ))}
    </>
  );
}
