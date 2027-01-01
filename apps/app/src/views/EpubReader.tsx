import { api, type Theme as AppTheme } from '@digibook/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import literata from '@fontsource-variable/literata/files/literata-latin-wght-normal.woff2?url';
import garamond from '@fontsource-variable/eb-garamond/files/eb-garamond-latin-wght-normal.woff2?url';
import source from '@fontsource-variable/source-serif-4/files/source-serif-4-latin-wght-normal.woff2?url';
import atkinson from '@fontsource-variable/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-wght-normal.woff2?url';
import inter from '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url';
import { ThemeButton } from '../components/Bits';
import { ChapterBar } from '../components/ChapterBar';
import { NoteEditor, NotesList, SearchPanel, type SearchHit } from '../components/ReaderPanels';
import { Voicebar } from '../components/Voicebar';
import { FootnoteSheet, type Footnote } from '../components/FootnoteSheet';
import type { Tools } from '../App';
import { LookupSheet } from '../components/LookupSheet';
import { SoFarSheet } from '../components/SoFarSheet';
import { TranslateSheet } from '../components/TranslateSheet';
import { SelectionMenu } from '../components/SelectionMenu';
import { MAX_SIZE, MIN_SIZE, READING_DEFAULTS, TextPanel, THEMES, type ReadingPrefs } from '../components/TextPanel';
import { BackIcon, BookmarkIcon, CloseIcon, ContentsIcon, HeadphonesIcon, InfoIcon, ReturnIcon, SearchIcon, SoFarIcon, TypeIcon } from '../icons';
import { sameChapter } from '../lib/audio';
import { ClubSheet } from '../components/ClubThread';
import { cutQuote, shareNote, useClub } from '../lib/clubs';
import { findQuotes } from '../lib/findwords';
import { cachedBooks, type OpenedBook } from '../lib/books';
import { placeQuery, placesOf, readPlace, swapFrom } from '../lib/swap';
import { NOTE_COLORS, type Note, type NoteColor } from '../lib/library';
import { addNote, deleteNote, listNotes, updateNote } from '../lib/notes';
import { PanelView } from '../components/PanelView';
import { panelAt, panelsOf, type Rect } from '../lib/panels';
import { attachDrag, canSlide, flip, holding, stopFlip, touches, type Drag, type Side } from '../lib/flip';
import { isNoteLink, noteAt, onlyPopup } from '../lib/footnote';
import { attachPinch } from '../lib/pinch';
import { passageAt, savePlace } from '../lib/place';
import { useProgressSaver } from '../lib/progress';
import { useRoom } from '../lib/room';
import { TheEnd } from '../components/TheEnd';
import { cleanPage, stripScripts } from '../lib/sanitize';
import { isNarrated, narration } from '../lib/narrator';
import { textOf, textUpTo } from '../lib/sofar';
import { fromXPointer, toXPointer } from '../lib/xpointer';
import { nearby, type Near } from '../lib/words';
import { sentences, type Sentence, type SpeechSource } from '../lib/voice';
import { go, link } from '../router';
import { minutes } from './Reading';

const FACES = { literata: ['Literata', literata, 'serif'], garamond: ['EB Garamond', garamond, 'serif'], source: ['Source Serif 4', source, 'serif'], inter: ['Inter', inter, 'sans-serif'], atkinson: ['Atkinson Hyperlegible Next', atkinson, 'sans-serif'] } as const;

/** The book's own page is another document, so it gets a real ink: `room` is what useRoom gives. The page colour shows through from .reader. */
function bookCss(p: ReadingPrefs, room: string): string {
  const [, text, mode] = room.split(' ');
  const ink = p.theme === 'cover' ? text : THEMES.find((t) => t[0] === p.theme)![3];
  const dark = p.theme === 'cover' ? mode === 'dark' : p.theme === 'night' || p.theme === 'black';
  const face = p.font === 'book' ? null : FACES[p.font];
  const family = face ? `"${face[0]}", ${face[2]}` : '';
  return `
    @namespace epub "http://www.idpf.org/2007/ops";
    ${face ? `@font-face { font-family: "${face[0]}"; src: url("${new URL(face[1], location.href)}") format("woff2"); font-weight: 200 900; font-display: swap; }` : ''}
    html { touch-action: pan-x pan-y; color-scheme: ${dark ? 'dark' : 'light'}; background: transparent; color: ${ink}; font-size: ${p.size}px; }
    body { background: transparent !important; ${dark ? `color: ${ink} !important;` : ''} }
    ${dark ? `a:link { color: ${p.theme === 'cover' ? ink : '#9db0ff'} !important; } body * { background-color: transparent !important; color: inherit !important; }` : ''}
    p, li, blockquote, dd, div { line-height: ${p.spacing} !important; }
    ${family ? `body, p, li, blockquote, dd, div, span { font-family: ${family} !important; }` : ''}
    ${p.justify ? 'p, li, blockquote, dd { text-align: justify !important; }' : ''}
    ${p.hyphens ? 'p, li, blockquote, dd { -webkit-hyphens: auto !important; hyphens: auto !important; hyphenate-limit-chars: 6 3 3; }' : ''}
    aside[epub|type~="footnote"] { display: none; }
    img, svg, video { max-width: 100%; height: auto; }
    ::selection { background: rgba(255, 85, 51, .28); }
  `;
}

interface View extends HTMLElement {
  book: FoliateBook & { metadata?: { language?: string | string[] }; dir?: string };
  renderer: HTMLElement & { setStyles?(css: string): void; nextSection(): Promise<void>; goTo(to: { index: number }): Promise<void>; scrollToAnchor?(to: Range, select?: boolean): Promise<void>; getContents(): { doc: Document; index: number }[]; atEnd?: boolean; index?: number; end?: number; viewSize?: number };
  lastLocation: Relocate | null;
  tts: { start(): string | undefined; next(): string | undefined; from(range: Range): string | undefined; setMark(mark: string): void } | null;
  open(book: FoliateBook): Promise<void>;
  init(opts: { lastLocation?: string | null; showTextStart?: boolean }): Promise<void>;
  goTo(target: string | number): Promise<void>;
  goToFraction(f: number): Promise<void>;
  goLeft(): Promise<void>;
  goRight(): Promise<void>;
  next(): Promise<void>;
  prev(): Promise<void>;
  initTTS(granularity?: string): Promise<void>;
  getSectionFractions(): number[];
  getCFI(index: number, range: Range): string;
  addAnnotation(a: { value: string; color?: NoteColor | null; club?: boolean }, remove?: boolean): Promise<unknown>;
  deleteAnnotation(a: { value: string }): Promise<unknown>;
  search(opts: { query: string }): AsyncGenerator<'done' | { progress?: number; label?: string; subitems?: { cfi: string; excerpt: { pre: string; match: string; post: string } }[] }>;
  clearSearch(): void;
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

/** A pop-up anchored over the text: a new selection, or a highlight that was tapped. */
type Pop = { x: number; y: number; below: boolean } & ({ kind: 'select'; cfi: string; text: string; near: Near; doc: Document } | { kind: 'note'; note: Note });

/** What was selected, or a tapped highlight, with the words around it. */
const pickedIn = (pop: Pop, max = 4000) => {
  const text = (pop.kind === 'select' ? pop.text : pop.note.quote).slice(0, max);
  return { text, near: pop.kind === 'select' ? pop.near : { sentence: text.slice(0, 600), paragraph: '' } };
};

/** KOReader's place in the book as one of ours, or null when this book has no such place. */
async function placeFrom(view: View, book: FoliateBook, xpointer: string): Promise<string | null> {
  try {
    const to = fromXPointer(xpointer)!;
    const doc = await book.sections![to.index]!.createDocument!();
    const range = doc.createRange();
    range.selectNodeContents(to.find(doc));
    range.collapse(true);
    return view.getCFI(to.index, range);
  } catch {
    return null;
  }
}

/** On the last page of the book. */
function atEnd(v: View): boolean {
  const { atEnd, end, viewSize, index } = v.renderer;
  const sections = v.book.sections ?? [];
  if (v.renderer.getAttribute('flow') === 'scrolled' && end !== undefined && viewSize !== undefined) return v.lastLocation?.section?.current === sections.length - 1 && end >= viewSize - 4;
  return atEnd ?? index === sections.length - 1; // Fixed pages know only which one they are.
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

export function EpubReader({
  book,
  onInfo,
  prefs: saved,
  onPrefs,
  onTheme,
  onReady,
  listen,
  at,
  tools,
  words,
  clubs,
}: {
  tools: Tools | undefined;
  /** Saving words is switched on for this reader. */
  words?: boolean;
  /** The reader is in a book club. */
  clubs?: boolean;
  /** Where to open, other than the reader's own place. */
  at: string | null;
  /** The first page is on screen, or there is an error to show in its place. */
  onReady: () => void;
  book: OpenedBook;
  onInfo: () => void;
  prefs: Partial<ReadingPrefs>;
  onPrefs: (p: ReadingPrefs) => void;
  onTheme: (t: AppTheme) => void;
  listen: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const viewRef = useRef<View | null>(null);
  const [prefs, setPrefs] = useState<ReadingPrefs>(() => ({ ...READING_DEFAULTS, ...saved }));
  const sizeRef = useRef(prefs.size);
  sizeRef.current = prefs.size;
  // Pinch changes the text size (the book reflows), shown in a small label while the fingers move.
  const [pinchSize, setPinchSize] = useState<number | null>(null);
  // Comic pages (a full-page picture): tap a panel to read panel by panel.
  const [panelView, setPanelView] = useState<{ url: string; width: number; height: number; rects: Rect[]; start: number } | null>(null);
  async function openComicPanel(e: MouseEvent, doc: Document) {
    const el = (e.target as Element | null)?.closest?.('img, image');
    if (!el || doc.getSelection()?.toString()) return;
    const r = el.getBoundingClientRect();
    const view = doc.documentElement;
    if (r.width * r.height < 0.5 * view.clientWidth * view.clientHeight) return; // Only a picture that fills the page.
    // The element lives in the book's frame, so check its tag rather than instanceof (another window's classes).
    const isImg = el.tagName.toLowerCase() === 'img';
    const url = isImg ? (el as HTMLImageElement).currentSrc || (el as HTMLImageElement).src : (el.getAttribute('href') ?? el.getAttribute('xlink:href') ?? '');
    if (!url) return;
    const img = isImg && (el as HTMLImageElement).complete ? (el as HTMLImageElement) : await loadImage(url);
    if (!img) return;
    const rects = panelsOf(img, viewRef.current?.book?.dir === 'rtl');
    const hit = panelAt(rects, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
    if (hit < 0) return;
    setPanelView({ url, width: img.naturalWidth, height: img.naturalHeight, rects, start: hit });
  }
  const room = useRoom();
  const [loc, setLoc] = useState<Relocate | null>(null);
  const [starts, setStarts] = useState<number[]>([]);
  const [toc, setToc] = useState<FoliateTocItem[]>([]);
  const [panel, setPanel] = useState<'toc' | 'notes' | 'search' | 'type' | null>(null);
  const [voice, setVoice] = useState(listen);
  const [narrated, setNarrated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [pop, setPop] = useState<Pop | null>(null);
  const [editing, setEditing] = useState<{ quote: string; note: string; club?: boolean; save: (text: string) => void } | null>(null);
  const [cfiLib, setCfiLib] = useState<typeof import('foliate-js/epubcfi.js') | null>(null);
  const [lookup, setLookup] = useState<{ text: string; near: Near } | null>(null);
  const [translating, setTranslating] = useState<{ text: string; near: Near } | null>(null);
  const [soFar, setSoFar] = useState(false);
  const [footnote, setFootnote] = useState<Footnote | null>(null);
  const sheet = Boolean(lookup || translating || soFar);
  const closeSheets = useCallback(() => (setLookup(null), setTranslating(null), setSoFar(false), setClubNote(null)), []);
  const [ended, setEnded] = useState(false);
  const [last, setLast] = useState(false); // Scrolled to the end, where no page turn can say so.
  const [said, setSaid] = useState<string | null>(null);
  // Where the reader was before a link, a search result or the contents took them elsewhere.
  const [back, setBack] = useState<{ cfi: string; at: number; turns: number } | null>(null);
  // What the club marked in this book, found by its words: everyone has their own copy.
  // shortcut: reads through the whole book to find them, once per visit and again when new ones open.
  const { club, reload: reloadClub } = useClub(book.id, clubs, loc?.fraction);
  const [clubNote, setClubNote] = useState<string | null>(null);
  const marks = useRef(new Map<string, string>());
  const quoted = club?.notes.filter((n) => n.quote && !club.members.find((p) => p.id === n.by)?.you) ?? [];
  const quotedKey = quoted.map((n) => n.id).join();
  useEffect(() => {
    let live = true;
    const known = new Set(marks.current.values());
    const v = viewRef.current;
    for (const [cfi, id] of marks.current) if (!quoted.some((n) => n.id === id)) (marks.current.delete(cfi), void v?.deleteAnnotation({ value: cfi }));
    const fresh = quoted.filter((n) => !known.has(n.id));
    if (fresh.length)
      void findQuotes(book.file, book.format, fresh.map((n) => ({ quote: n.quote.replace(/…$/, ''), at: n.progress }))).then((places) => {
        if (!live) return;
        places.forEach((p, i) => {
          // On the very words the reader marked too, their own mark stays; the club's note is on its page.
          // A few common words can stand in many places: far from where they were marked, it is not them.
          if (!p || Math.abs(p.progress - fresh[i]!.progress) > 0.1 || notesRef.current.some((n) => n.locator === p.locator)) return;
          marks.current.set(p.locator, fresh[i]!.id);
          void viewRef.current?.addAnnotation({ value: p.locator, club: true });
        });
      }, () => {});
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quotedKey, book]);
  const notesRef = useRef<Note[]>([]);
  notesRef.current = notes;
  const save = useProgressSaver(book.id);

  /** Where a range sits on screen, relative to the reader, for the pop-up. */
  const placeOver = useCallback((range: Range, doc: Document) => {
    const frame = doc.defaultView?.frameElement as HTMLElement | null;
    const box = root.current?.getBoundingClientRect();
    const rects = [...range.getClientRects()].filter((r) => r.width > 0);
    const r = rects[0] ?? range.getBoundingClientRect();
    if (!frame || !box) return null;
    const f = frame.getBoundingClientRect();
    const x = Math.min(Math.max(f.left + r.left + r.width / 2 - box.left, 120), box.width - 120);
    const top = f.top + r.top - box.top;
    return top < 130 ? { x, y: f.top + r.bottom - box.top + 10, below: true } : { x, y: top - 10, below: false };
  }, []);

  /** Goes somewhere else in the book, and offers the way back. */
  const jump = (go: (v: View) => Promise<unknown>) => {
    const v = viewRef.current;
    if (!v) return;
    const from = v.lastLocation;
    return go(v).then(() => void (from?.cfi && setBack({ cfi: from.cfi, at: from.fraction, turns: 0 })));
  };

  /** A note number opens its note over the page; any other link goes there. */
  async function openLink(b: FoliateBook, a: Element, href: string) {
    const follow = () => void jump((v) => v.goTo(href));
    if (!isNoteLink(a)) return follow();
    try {
      const to = await b.resolveHref!(href);
      const doc = await b.sections![to!.index]!.createDocument!();
      const el = noteAt(to!.anchor(doc));
      if (!el) return follow();
      setPop(null);
      setPanel(null);
      closeSheets();
      setFootnote({ label: a.textContent!.trim().replace(/^[[(]|[\])]$/g, ''), el, go: onlyPopup(el) ? undefined : follow });
    } catch {
      follow();
    }
  }

  useEffect(() => {
    let cancelled = false;
    let view: View | null = null;
    let held = -1;
    let prefetch: (index?: number) => void = () => {};
    let release = () => {};
    (async () => {
      const [{ makeBook }, { Overlayer }, cfi, list] = await Promise.all([
        import('foliate-js/view.js'),
        import('foliate-js/overlayer.js'),
        import('foliate-js/epubcfi.js'),
        listNotes(book.id).catch(() => [] as Note[]),
      ]);
      setCfiLib(cfi);
      setNotes(list);
      const parsed = await makeBook(book.file);
      parsed.transformTarget?.addEventListener('data', (e) => {
        const d = (e as CustomEvent<{ data: unknown; type: string }>).detail;
        if (/html|xml/.test(d.type)) d.data = Promise.resolve(d.data).then((x) => (typeof x === 'string' ? stripScripts(x) : x));
      });
      // Kindle books have no such hook, but write their pages through this.
      if (parsed.serializer) parsed.serializer = { serializeToString: (d) => new XMLSerializer().serializeToString(cleanPage(d)) };
      if (cancelled) return;
      // The next chapter is unpacked ahead (a held reference in foliate's loader), so turning into it is instant.
      // Moving on lets the previous hold go; the reader itself already lets go of chapters it has left.
      const sections = parsed.sections ?? [];
      prefetch = (index?: number) => {
        const want = index === undefined ? -1 : index + 1;
        if (want === held || !sections[want]?.load) return;
        if (held >= 0) sections[held]?.unload?.();
        held = want;
        void Promise.resolve(sections[want].load!()).catch(() => {});
      };
      release = () => {
        if (held >= 0) sections[held]?.unload?.();
        held = -1;
      };
      view = document.createElement('foliate-view') as View;
      viewRef.current = view;
      stage.current!.append(view);
      await view.open(parsed);
      view.renderer.setAttribute('flow', prefs.flow);
      view.renderer.setAttribute('max-inline-size', '720px');
      view.renderer.setAttribute('gap', `${prefs.margin}%`);
      // Pages turn like paper (turnTo). Where the browser can't do that, they slide.
      view.renderer.toggleAttribute('animated', canSlide());
      // Fixed-layout books (comics, picture books) have no styles to set: their pages show as designed.
      view.renderer.setStyles?.(bookCss(prefs, room));
      view.addEventListener('relocate', (e) => {
        const d = (e as CustomEvent<Relocate>).detail;
        setLoc(d);
        setPop(null);
        // Reading on for a few pages means the reader is staying.
        setBack((b) => (b && b.turns < 6 ? { ...b, turns: b.turns + 1 } : null));
        setLast(!inPages() && atEnd(view!));
        const shown = view!.renderer.getContents()[0]?.index;
        save(d.cfi, d.fraction, book.format === 'epub' && shown !== undefined ? toXPointer(shown, d.range) : null);
        dispatchEvent(new Event('digibook:page')); // Someone is reading (lib/clock). The book's own frame keeps its touches to itself.
        savePlace(book.id, { locator: d.cfi, progress: d.fraction, label: d.tocItem?.label?.trim() ?? '', left: d.time?.total, ...passageAt(d.range, book.language) });
        prefetch(shown);
      });
      // Highlights: drawn on each section's overlay as it loads, and tappable.
      view.addEventListener('create-overlay', () => {
        for (const n of notesRef.current) if (n.kind === 'highlight') void view!.addAnnotation({ value: n.locator, color: n.color });
        for (const value of marks.current.keys()) void view!.addAnnotation({ value, club: true });
      });
      view.addEventListener('draw-annotation', (e) => {
        const { draw, annotation } = (e as CustomEvent<{ draw: (f: unknown, o: unknown) => void; annotation: { color?: NoteColor; club?: boolean } }>).detail;
        if (annotation.club) return draw(Overlayer.underline, { color: '#FF5533' });
        draw(Overlayer.highlight, { color: NOTE_COLORS[annotation.color ?? 'yellow'] });
      });
      view.addEventListener('show-annotation', (e) => {
        const { value, range } = (e as CustomEvent<{ value: string; range: Range }>).detail;
        const theirs = marks.current.get(value);
        if (theirs) {
          setPop(null);
          setPanel(null);
          closeSheets();
          return setClubNote(theirs);
        }
        const note = notesRef.current.find((n) => n.locator === value);
        const at = note && range.startContainer.ownerDocument ? placeOver(range, range.startContainer.ownerDocument) : null;
        if (note && at) setPop({ kind: 'note', note, ...at });
      });
      // A web link in a book opens in its own tab, which can't reach back to this one.
      view.addEventListener('external-link', (e) => {
        e.preventDefault();
        const { href } = (e as CustomEvent<{ href: string }>).detail;
        if (/^(https?|mailto):/i.test(href)) window.open(href, '_blank', 'noopener,noreferrer');
      });
      view.addEventListener('link', (e) => {
        const { a, href } = (e as CustomEvent<{ a: Element; href: string }>).detail;
        e.preventDefault();
        void openLink(parsed, a, href);
      });
      view.addEventListener('load', (e) => {
        const { doc, index } = (e as CustomEvent<{ doc: Document; index: number }>).detail;
        doc.addEventListener('keydown', onKey);
        attachDrag(doc.defaultView!, { ready: () => inPages() && (doc.getSelection()?.isCollapsed ?? true), turn: turnTo, hold: true });
        doc.addEventListener('click', (e) => void openComicPanel(e, doc));
        const pinchTo = (scale: number) => Math.round(Math.min(MAX_SIZE, Math.max(MIN_SIZE, sizeRef.current * scale)));
        attachPinch(doc, {
          move: (scale) => setPinchSize(pinchTo(scale)),
          end: (scale) => {
            setPinchSize(null);
            const size = pinchTo(scale);
            setPrefs((x) => (x.size === size ? x : { ...x, size }));
          },
        });
        // A finished selection offers highlight colours and a note.
        const onSelect = () =>
          setTimeout(() => {
            const sel = doc.getSelection();
            if (!sel || sel.isCollapsed || !sel.rangeCount) return;
            const range = sel.getRangeAt(0);
            const text = sel.toString().trim();
            const at = placeOver(range, doc);
            if (!text || !at || !viewRef.current) return;
            setPop({ kind: 'select', cfi: viewRef.current.getCFI(index, range), text: text.slice(0, 4000), near: nearby(range, doc.documentElement.lang || null), doc, ...at });
          }, 10);
        doc.addEventListener('pointerup', onSelect);
        doc.addEventListener('keyup', (k) => k.shiftKey && onSelect());
      });
      setToc(parsed.toc ?? []);
      setStarts(view.getSectionFractions());
      setNarrated(isNarrated(parsed));
      // Read on in KOReader: its place is written another way. What can't be found there is found by how far it is.
      const far = book.locator?.startsWith('kor:') ? { cfi: await placeFrom(view, parsed, book.locator.slice(4)), at: book.progress ?? 0 } : null;
      await view.init({ lastLocation: far ? far.cfi : book.locator, showTextStart: !book.locator });
      if (far && !far.cfi) await view.goToFraction(far.at);

      // From the audiobook of this book: the same chapter, as far into it.
      const from = readPlace(location.search);
      if (from && !cancelled) {
        const places = await placesOf(parsed, view.getSectionFractions());
        const i = sameChapter(from.chapter, places.map((p) => p.label));
        history.replaceState(null, '', location.pathname);
        await view.goToFraction(i < 0 ? from.of : places[i]!.start + from.within * ((places[i + 1]?.start ?? 1) - places[i]!.start));
      }
      if (at?.startsWith('epubcfi(') && !cancelled) await jump((v) => v.goTo(at));
      if (!cancelled) onReady();
    })().catch(() => {
      if (cancelled) return;
      setError("This book couldn't be opened. The file may be damaged.");
      onReady();
    });
    const inPages = () => viewRef.current?.renderer?.getAttribute('flow') === 'paginated';
    /** Turns to the page on the left or right, as paper bound on the side the book opens from. */
    const turnTo = (side: Side, drag?: Drag) => {
      const v = viewRef.current;
      if (!v || holding()) return;
      const go = () => (side === 'left' ? v.goLeft() : v.goRight());
      // An open menu lies over the page, and a turning page would cover it.
      if (inPages() && (side === 'right') !== (v.book.dir === 'rtl') && atEnd(v)) return setEnded(true);
      if (!inPages() || root.current!.querySelector('.pop')) return void go();
      const rtl = v.book.dir === 'rtl';
      const el = stage.current!;
      let going: Promise<void>;
      void flip(
        el,
        {
          on: (side === 'right') !== rtl,
          hinge: rtl ? 'right' : 'left',
          seeThrough: true,
          paper: () => ({ x: 0, y: 0, w: el.clientWidth, h: el.clientHeight, color: getComputedStyle(root.current!).backgroundColor }),
          drag,
          // The engine ignores a turn while it is still finishing the last one.
          undo: () => going.then(() => (side === 'left' ? v.goRight() : v.goLeft())),
        },
        async () => {
          // The engine waits a little after a turn; the new page is in place as soon as it reports where it is.
          let moved = false;
          const there = new Promise<void>((r) => v.addEventListener('relocate', () => ((moved = true), r()), { once: true }));
          going = go();
          await Promise.race([going, there]);
          return moved;
        },
      );
    };
    const undrag = attachDrag(window, { ready: (e) => inPages() && touches(stage.current!, e), turn: turnTo, hold: true });
    const onKey = (e: KeyboardEvent) => {
      const v = viewRef.current;
      if (e.key === 'Escape') {
        setPanel(null);
        setPop(null);
        closeSheets();
        setFootnote(null);
        return;
      }
      if (!v || (e.target as HTMLElement)?.closest?.('input, select, textarea')) return;
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') turnTo('left');
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') turnTo('right');
    };
    addEventListener('keydown', onKey);
    return () => {
      cancelled = true;
      removeEventListener('keydown', onKey);
      undrag();
      stopFlip();
      release();
      view?.close();
      view?.remove();
      viewRef.current = null;
    };
    // The book is opened once; preference changes are applied below without reopening it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book]);

  // Preferences apply at once and are saved to the account a moment later, so they follow the reader to other devices.
  const first = useRef(true);
  useEffect(() => {
    const v = viewRef.current;
    if (v?.renderer) {
      v.renderer.setAttribute('flow', prefs.flow);
      v.renderer.setAttribute('gap', `${prefs.margin}%`);
      v.renderer.setStyles?.(bookCss(prefs, room));
    }
  }, [prefs, room]);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => {
      onPrefs(prefs);
      void api('/me', { method: 'PATCH', body: { readingPrefs: prefs } }).catch(() => {});
    }, 1200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs]);

  /** The audiobook of this book, when the reader has it: a person reading beats a voice from the device. */
  const audiobook = useMemo(() => cachedBooks()?.find((b) => b.ebookId === book.id)?.id, [book.id]);
  const toAudio = async () => {
    const v = viewRef.current;
    if (!v) return;
    go(`/read/${audiobook}?${placeQuery(swapFrom(await placesOf(v.book, starts), loc?.fraction ?? 0))}`);
  };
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

  /** The voice the publisher recorded, when the book has one. */
  const narrator = useMemo(() => {
    const b = narrated ? viewRef.current?.book : null;
    if (!b) return undefined;
    const source = narration(
      b,
      () => {
        const v = viewRef.current;
        const shown = v?.renderer.getContents()[0];
        return v && shown ? { index: shown.index, range: v.lastLocation?.range ?? null } : null;
      },
      async (i) => {
        const v = viewRef.current;
        if (!v) return null;
        await v.renderer.goTo({ index: i });
        return v.renderer.getContents().find((x) => x.index === i)?.doc ?? null;
      },
      (range) => {
        const r = viewRef.current?.renderer;
        if (r?.scrollToAnchor) return void r.scrollToAnchor(range, true);
        // Picture books have fixed pages: nothing to scroll, only the words to mark.
        const sel = range.startContainer.ownerDocument?.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
      },
    );
    return { source, loadBlob: (href: string) => b.loadBlob!(href) };
  }, [narrated]);

  // ===== Bookmarks and highlights =====

  const sorted = useMemo(() => {
    if (!cfiLib) return notes;
    return [...notes].sort((a, b) => {
      try {
        return cfiLib.compare(a.locator, b.locator);
      } catch {
        return (a.progress ?? 0) - (b.progress ?? 0);
      }
    });
  }, [notes, cfiLib]);

  /** The bookmark on the page being read, if there is one. */
  const bookmark = useMemo(() => {
    if (!loc?.cfi || !cfiLib) return null;
    try {
      const start = cfiLib.collapse(loc.cfi);
      const end = cfiLib.collapse(loc.cfi, true);
      return notes.find((n) => n.kind === 'bookmark' && cfiLib.compare(n.locator, start) >= 0 && cfiLib.compare(n.locator, end) <= 0) ?? null;
    } catch {
      return null;
    }
  }, [loc, notes, cfiLib]);

  async function toggleBookmark() {
    if (!loc?.cfi || !cfiLib) return;
    if (bookmark) {
      setNotes((x) => x.filter((n) => n.id !== bookmark.id));
      await deleteNote(bookmark).catch(() => setNotes((x) => [...x, bookmark]));
      return;
    }
    const created = await addNote({ bookId: book.id, kind: 'bookmark', locator: cfiLib.collapse(loc.cfi), quote: '', note: '', label: loc.tocItem?.label?.trim() ?? '', progress: loc.fraction }).catch(() => null);
    if (created) setNotes((x) => [...x, created]);
  }

  async function highlight(color: NoteColor, withNote?: string) {
    if (pop?.kind !== 'select') return;
    const { cfi, text, doc } = pop;
    setPop(null);
    doc.getSelection()?.removeAllRanges();
    const created = await addNote({ bookId: book.id, kind: 'highlight', locator: cfi, color, quote: text, note: withNote ?? '', label: loc?.tocItem?.label?.trim() ?? '', progress: loc?.fraction ?? null }).catch(() => null);
    if (!created) return;
    setNotes((x) => [...x, created]);
    void viewRef.current?.addAnnotation({ value: created.locator, color: created.color });
  }

  async function recolor(n: Note, color: NoteColor) {
    setPop(null);
    setNotes((x) => x.map((y) => (y.id === n.id ? { ...y, color } : y)));
    void viewRef.current?.addAnnotation({ value: n.locator, color });
    await updateNote(n, { color }).catch(() => {});
  }

  async function remove(n: Note) {
    setPop(null);
    setNotes((x) => x.filter((y) => y.id !== n.id));
    if (n.kind === 'highlight') void viewRef.current?.deleteAnnotation({ value: n.locator });
    await deleteNote(n).catch(() => setNotes((x) => [...x, n]));
  }

  const editNote = (n: Note) =>
    setEditing({
      quote: n.quote,
      note: n.note,
      save: (text) => {
        setEditing(null);
        setNotes((x) => x.map((y) => (y.id === n.id ? { ...y, note: text } : y)));
        void updateNote(n, { note: text }).catch(() => {});
      },
    });

  const runSearch = useCallback(async (q: string, onHit: (h: SearchHit[]) => void, onProgress: (f: number) => void, signal: AbortSignal) => {
    const v = viewRef.current;
    if (!v) return;
    for await (const r of v.search({ query: q })) {
      if (signal.aborted || r === 'done') break;
      if (r.progress !== undefined) onProgress(r.progress);
      if (r.subitems) onHit(r.subitems.map((s) => ({ key: s.cfi, label: r.label ?? '', ...s.excerpt, target: s.cfi })));
    }
  }, []);

  /** Every word from the start to the end of the page on screen. */
  const gather = useCallback(async () => {
    const v = viewRef.current;
    const here = v?.renderer.getContents()[0]?.index;
    if (!v?.book || here === undefined || !loc) return '';
    const parts: string[] = [];
    for (const s of (v.book.sections ?? []).slice(0, here)) {
      const doc = await s.createDocument?.().catch(() => null);
      if (doc) parts.push(textOf(doc.querySelector('body') ?? doc.documentElement));
    }
    if (loc.range) parts.push(textUpTo(loc.range));
    return parts.filter(Boolean).join('\n');
  }, [loc]);

  function closePop() {
    if (pop?.kind === 'select') pop.doc.getSelection()?.removeAllRanges();
    setPop(null);
  }
  function copy(text: string) {
    closePop();
    navigator.clipboard.writeText(text).then(
      () => setSaid('Copied'),
      () => setSaid('Not copied. Your browser said no.'),
    );
  }
  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => setSaid(null), 1600);
    return () => clearTimeout(t);
  }, [said]);

  /** A passage goes to the club with a few words, or without. */
  const toClub = (quote: string, note: string, label: string, progress: number) =>
    setEditing({
      quote: cutQuote(quote),
      note: note.slice(0, 1000),
      club: true,
      save: (text) => {
        setEditing(null);
        shareNote(club!.id, { quote: cutQuote(quote), note: text, label, progress }).then(() => (setSaid('Shared with the club'), reloadClub()), (e: Error) => setSaid(e.message));
      },
    });
  const stay = useCallback(() => setEnded(false), []);
  const openPanel = (p: typeof panel) => {
    if (panel === 'search' && p !== 'search') viewRef.current?.clearSearch();
    setPop(null);
    closeSheets();
    setFootnote(null);
    setPanel(panel === p ? null : p);
  };
  const set = (p: Partial<ReadingPrefs>) => setPrefs((x) => ({ ...x, ...p }));
  const pct = Math.round((loc?.fraction ?? book.progress ?? 0) * 100);

  return (
    <div className="reader" data-t={prefs.theme} ref={root}>
      <div className="rtop">
        <a className="icon" href="/" onClick={link} aria-label="Back">
          <BackIcon />
        </a>
        <button className="icon" type="button" aria-label="Contents and notes" aria-expanded={panel === 'toc' || panel === 'notes'} onClick={() => openPanel(panel === 'notes' ? 'notes' : 'toc')}>
          <ContentsIcon />
        </button>
        <button className="icon" type="button" aria-label="Search in book" aria-expanded={panel === 'search'} onClick={() => openPanel('search')}>
          <SearchIcon />
        </button>
        <div className="mid">
          <b>{book.title}</b>
          {loc?.tocItem?.label ?? ''}
        </div>
        <button className="icon" type="button" aria-label={bookmark ? 'Remove bookmark' : 'Bookmark this page'} aria-pressed={Boolean(bookmark)} onClick={() => void toggleBookmark()}>
          <BookmarkIcon filled={Boolean(bookmark)} />
        </button>
        <button className="icon onlyxs" type="button" aria-label={audiobook ? 'Listen to the audiobook' : 'Read aloud'} aria-pressed={audiobook ? undefined : voice} onClick={() => (audiobook ? toAudio() : setVoice(!voice))}>
          <HeadphonesIcon />
        </button>
        <button className="icon" type="button" aria-label="Text and page colour" aria-expanded={panel === 'type'} onClick={() => openPanel('type')}>
          <TypeIcon />
        </button>
        <ThemeButton onTheme={onTheme} className="hidexs" />
        <button className="icon hidexs" type="button" aria-label="Book details" onClick={onInfo}>
          <InfoIcon />
        </button>
      </div>
      {bookmark && <span className="rbm" aria-hidden="true" />}
      {/* The pages behind you and ahead of you, as the edges of the book block. */}
      <span className="edge" aria-hidden="true" style={{ width: Math.round((loc?.fraction ?? 0) * 20) * 4 }} />
      <span className="edge right" aria-hidden="true" style={{ width: Math.round((1 - (loc?.fraction ?? 0)) * 20) * 4 }} />

      <div className="stage" ref={stage} onClick={() => (setPanel(null), closeSheets(), setFootnote(null))}>
        {error && <div className="status">{error}</div>}
        {panelView && (
          <PanelView
            id={panelView.url}
            src={panelView.url}
            width={panelView.width}
            height={panelView.height}
            panels={panelView.rects}
            start={panelView.start}
            onClose={() => setPanelView(null)}
            onPastEnd={(dir) => {
              setPanelView(null);
              void (dir > 0 ? viewRef.current?.next() : viewRef.current?.prev());
            }}
          />
        )}
        {pinchSize !== null && (
          <div className="zoomtag" role="status">
            Text size {pinchSize}px
          </div>
        )}
      </div>

      {(panel === 'toc' || panel === 'notes') && (
        <nav className="pop drawer toc" aria-label={panel === 'toc' ? 'Contents' : 'Bookmarks and highlights'}>
          <div className="sheethead">
            <h2>{book.title}</h2>
            <button type="button" className="icon onlyxs" aria-label="Book details" onClick={onInfo}>
              <InfoIcon />
            </button>
            <button type="button" className="icon" aria-label="Close" onClick={() => setPanel(null)}>
              <CloseIcon />
            </button>
          </div>
          <div className="seg tabs" role="group" aria-label="Show">
            <button type="button" aria-pressed={panel === 'toc'} onClick={() => setPanel('toc')}>
              Contents
            </button>
            <button type="button" aria-pressed={panel === 'notes'} onClick={() => setPanel('notes')}>
              Notes{notes.length ? `, ${notes.length}` : ''}
            </button>
          </div>
          {panel === 'toc' ? (
            <>
              {tools?.ai && (
                <button type="button" className="sofar" onClick={() => (setPanel(null), setSoFar(true))}>
                  <SoFarIcon />
                  The story so far
                </button>
              )}
              {toc.length === 0 && <p className="meta pad">This book has no table of contents.</p>}
              <TocList
                items={toc}
                current={loc?.tocItem?.href}
                go={(href) => {
                  void jump((v) => v.goTo(href));
                  setPanel(null);
                }}
              />
            </>
          ) : (
            <NotesList
              notes={sorted}
              bookId={book.id}
              canHighlight
              go={(n) => {
                void jump((v) => v.goTo(n.locator));
                setPanel(null);
              }}
              onDelete={(n) => void remove(n)}
              onEdit={editNote}
            />
          )}
        </nav>
      )}
      {panel === 'search' && (
        <div className="pop drawer">
          <div className="sheethead">
            <h2>Search in this book</h2>
            <button type="button" className="icon" aria-label="Close" onClick={() => openPanel('search')}>
              <CloseIcon />
            </button>
          </div>
          <SearchPanel run={runSearch} onClear={() => viewRef.current?.clearSearch()} go={(h) => void jump((v) => v.goTo(String(h.target)))} />
        </div>
      )}
      {panel === 'type' && <TextPanel prefs={prefs} set={set} onClose={() => setPanel(null)} />}
      {lookup && <LookupSheet key={lookup.text} text={lookup.text} lang={lang} saving={words ? { bookId: book.id, near: lookup.near } : undefined} onClose={closeSheets} />}
      {translating && tools?.translate && <TranslateSheet service={tools.translate} key={translating.text} text={translating.text} near={translating.near} canSave={words} bookId={book.id} lang={lang} onClose={closeSheets} />}
      {soFar && tools?.ai && <SoFarSheet service={tools.ai} bookId={book.id} percent={Math.round((loc?.fraction ?? 0) * 100)} gather={gather} onClose={closeSheets} />}
      {club && clubNote && <ClubSheet club={club} id={clubNote} onChange={reloadClub} onClose={closeSheets} />}
      {footnote && <FootnoteSheet note={footnote} onClose={() => setFootnote(null)} />}

      {pop && (
        <SelectionMenu
          at={pop}
          color={pop.kind === 'note' ? pop.note.color : null}
          onColor={(c) => void (pop.kind === 'select' ? highlight(c) : recolor(pop.note, c))}
          onCopy={() => copy(pop.kind === 'select' ? pop.text : pop.note.quote)}
          onLookup={() => {
            setFootnote(null);
            setPanel(null);
            closeSheets();
            setLookup(pickedIn(pop, 120));
            closePop();
          }}
          onTranslate={
            tools?.translate
              ? () => {
                  setFootnote(null);
                  setPanel(null);
                  closeSheets();
                  setTranslating(pickedIn(pop));
                  closePop();
                }
              : undefined
          }
          onNote={() => {
            if (pop.kind === 'note') return setPop(null), editNote(pop.note);
            setEditing({ quote: pop.text, note: '', save: (t) => (setEditing(null), void highlight('yellow', t)) });
          }}
          onShare={
            club
              ? () => {
                  if (pop.kind === 'note') toClub(pop.note.quote, pop.note.note, pop.note.label, pop.note.progress ?? loc?.fraction ?? 0);
                  else toClub(pop.text, '', loc?.tocItem?.label?.trim() ?? '', loc?.fraction ?? 0);
                  closePop();
                }
              : undefined
          }
          onRemove={pop.kind === 'note' ? () => void remove(pop.note) : undefined}
        />
      )}
      {said && (
        <div className="zoomtag" role="status">
          {said}
        </div>
      )}
      {editing && <NoteEditor note={editing} onSave={editing.save} onClose={() => setEditing(null)} />}

      {voice && loc && <Voicebar source={speech} narrator={narrator} lang={lang} chapters book={book} place={loc.tocItem?.label?.trim() ?? ''} auto />}
      {last && !back && !panel && !footnote && !sheet && (
        <button type="button" className="btn pri goback" onClick={() => setEnded(true)}>
          Finish
        </button>
      )}
      {ended && <TheEnd book={book} notes={notes} onBack={stay} />}
      {back && !footnote && !sheet && (
        <button
          type="button"
          className="btn pri goback"
          onClick={() => {
            void viewRef.current?.goTo(back.cfi).then(() => setBack(null));
          }}
        >
          <ReturnIcon />
          Back to {Math.round(back.at * 100)}%
        </button>
      )}
      <div className="rfoot">
        <ChapterBar starts={starts} at={loc?.fraction ?? book.progress ?? 0} onSeek={(f) => void jump((v) => v.goToFraction(f))} />
        <div className="facts">
          <span>{loc?.time ? `${minutes(loc.time.section)} left in chapter` : ''}</span>
          <button type="button" className="btn soft hidexs" aria-pressed={audiobook ? undefined : voice} onClick={() => (audiobook ? toAudio() : setVoice(!voice))}>
            <HeadphonesIcon />
            {voice ? 'Stop listening' : 'Listen from here'}
          </button>
          <span>
            {pct}%{loc?.time ? `, ${minutes(loc.time.total)} left in book` : ''}
          </span>
        </div>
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

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}
