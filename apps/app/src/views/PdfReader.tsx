import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Spin } from '@digibook/ui';
import { Lines } from '../components/Waiting';
import { NotesList, SearchPanel, type SearchHit } from '../components/ReaderPanels';
import { Voicebar } from '../components/Voicebar';
import { BackIcon, BookmarkIcon, ContentsIcon, FitIcon, ForwardIcon, HeadphonesIcon, InfoIcon, MinusIcon, MoonIcon, PanelsIcon, PlusIcon, SearchIcon } from '../icons';
import { PanelView } from '../components/PanelView';
import { panelAt, panelsOf, type Rect } from '../lib/panels';
import type { OpenedBook } from '../lib/books';
import type { Note } from '../lib/library';
import { addNote, deleteNote, listNotes } from '../lib/notes';
import { loadPdf, type PdfDoc } from '../lib/pdf';
import type { Paper } from '@digibook/ui/curl';
import { attachDrag, canSlide, flip, holding, stopFlip, touches, type Drag } from '../lib/flip';
import { attachPinch } from '../lib/pinch';
import { clampZoom, settleZoom, stepZoom } from '../lib/zoom';
import { savePlace } from '../lib/place';
import { useProgressSaver } from '../lib/progress';
import { sentences, type SpeechSource } from '../lib/voice';
import { link } from '../router';

/** How long the page bar takes to turn into the panel view's bar (books.css: --turn). */
const BAR_TURN = 520;
/** Opening, the light and the round buttons land a little after the bar. */
const BAR_LANDED = 620;
const MAX_CANVAS_PIXELS = 12_000_000;
const FIT_MAX_WIDTH = 920;

interface OutlineItem {
  title: string;
  page: number | null;
  items: OutlineItem[];
}

/** One page at a time, drawn to a canvas. Zoom is relative to fit width (1); night mode inverts the page. */
export function PdfReader({ book, onInfo, onReady, listen }: { book: OpenedBook; onInfo: () => void; onReady: () => void; listen: boolean }) {
  const [pdf, setPdf] = useState<PdfDoc | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(() => Math.max(1, Number(book.locator) || 1));
  const [input, setInput] = useState(String(page));
  const [zoom, setZoom] = useState(1);
  const [night, setNight] = useState(() => localStorage.getItem('db-pdf-night') === '1');
  const [voice, setVoice] = useState(listen);
  const [wide] = useState(() => matchMedia('(min-width: 1100px)').matches);
  // Comic pages: the panels found on the page shown, and the panel view when it is open.
  const [panels, setPanels] = useState<{ page: number; rects: Rect[] }>({ page: 0, rects: [] });
  /** The bars are turning over, on the way into or out of the panel view. */
  const [turning, setTurning] = useState(false);
  const turnTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const turnBars = (ms: number, then: () => void) => {
    clearTimeout(turnTimer.current);
    setTurning(true);
    turnTimer.current = setTimeout(() => {
      setTurning(false);
      then();
    }, ms);
  };
  useEffect(() => () => clearTimeout(turnTimer.current), []);
  const [panelView, setPanelView] = useState<{ id: number; url: string | null; still: HTMLCanvasElement; from: DOMRect; width: number; height: number; rects: Rect[]; start: number; leaving?: DOMRect } | null>(null);
  const reopen = useRef<1 | -1 | null>(null);
  const opening = useRef(0);
  const sharpening = useRef<{ cancel(): void } | null>(null);
  const [panel, setPanel] = useState<'outline' | 'pages' | 'notes' | 'search' | null>(null);
  const [outline, setOutline] = useState<OutlineItem[] | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const sheet = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const pageRef = useRef(page);
  // The size on screen: the page at fit width, times the zoom. A pinch changes it before `zoom` and the sharp redraw follow.
  const fitSize = useRef({ w: 1, h: 1 });
  const zoomRef = useRef(1);
  const tag = useRef<HTMLDivElement>(null);
  // A page that takes a while to draw (a jump far away, a heavy scan) shows as an empty sheet until it is there.
  const drawn = useRef(0);
  const lateRef = useRef(false);
  const [late, setLateState] = useState<{ w: number; h: number } | null>(null);
  const setLate = (v: typeof late) => ((lateRef.current = Boolean(v)), setLateState(v));
  const texts = useRef(new Map<number, string>());
  const save = useProgressSaver(book.id);

  useEffect(() => {
    let doc: PdfDoc | null = null;
    let cancelled = false;
    void listNotes(book.id).then((n) => !cancelled && setNotes(n), () => {});
    book.file
      .arrayBuffer()
      .then(loadPdf)
      .then((d) => {
        doc = d;
        if (cancelled) return void d.loadingTask.destroy();
        setPdf(d);
        setPage((p) => Math.min(p, d.numPages));
      })
      .catch(() => {
        if (cancelled) return;
        setError("This PDF couldn't be opened. The file may be damaged.");
        onReady();
      });
    return () => {
      cancelled = true;
      void doc?.loadingTask.destroy();
    };
  }, [book, onReady]);

  // Pages are drawn off screen, so the old page stays up until the new one is ready, then the old one turns over like paper.
  // The next page (and the one before) is drawn ahead of time, so turning is instant; any other page is let go.
  const cache = useRef(new Map<number, { key: string; canvas: HTMLCanvasElement }>());
  const turn = useRef<1 | -1 | 0>(0);
  const drag = useRef<Drag | null>(null);
  const painted = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      for (const c of cache.current.values()) c.canvas.width = c.canvas.height = 0;
      cache.current.clear();
    },
    [pdf],
  );

  /** The finger let go too early: the page before is put back, under the picture of it that is still showing. */
  const putBack = (n: number) =>
    new Promise<void>((r) => {
      painted.current = () => ((painted.current = null), r());
      setTimeout(r, 1500);
      setPage(n);
    });

  // Draw the current page whenever the page, zoom or available width changes.
  useEffect(() => {
    if (!pdf || !canvas.current || !sheet.current) return;
    const tasks = new Set<{ cancel(): void }>();
    let cancelled = false;

    const layout = async (n: number) => {
      const p = await pdf.getPage(n);
      const base = p.getViewport({ scale: 1 });
      const avail = sheet.current!.clientWidth - 2 * parseFloat(getComputedStyle(sheet.current!).paddingLeft);
      // Fit width, but no wider than a comfortable reading column on a big screen.
      const fit = Math.max(1, Math.min(avail, FIT_MAX_WIDTH)) / base.width;
      const scale = fit * zoom;
      // Phones (iOS above all) draw a blank page when a canvas is larger than about 16 million pixels, so very large
      // zooms are drawn at a lower density instead of not at all.
      const dpr = Math.min(devicePixelRatio, Math.sqrt(MAX_CANVAS_PIXELS / (base.width * scale * base.height * scale)));
      return { p, fit: { w: base.width * fit, h: base.height * fit }, vp: p.getViewport({ scale: scale * dpr }), key: `${scale.toFixed(4)}@${dpr.toFixed(3)}` };
    };

    const renderOff = async (n: number): Promise<HTMLCanvasElement | null> => {
      const { p, vp, key } = await layout(n);
      const hit = cache.current.get(n);
      if (hit?.key === key) return hit.canvas;
      const off = document.createElement('canvas');
      off.width = Math.floor(vp.width);
      off.height = Math.floor(vp.height);
      const task = p.render({ canvas: off, viewport: vp });
      tasks.add(task);
      const ok = await task.promise.then(
        () => true,
        () => false,
      );
      tasks.delete(task);
      if (!ok || cancelled) {
        off.width = off.height = 0;
        return null;
      }
      if (hit) hit.canvas.width = hit.canvas.height = 0;
      cache.current.set(n, { key, canvas: off });
      return off;
    };

    const draw = async () => {
      const { fit } = await layout(page);
      if (cancelled) return;
      const off = await renderOff(page);
      if (!off || cancelled) return;
      const c = canvas.current!;
      clearTimeout(waiting);
      const jumped = lateRef.current; // The old page is covered already, so there is nothing left to turn over.
      if (jumped) (turn.current = 0), sheet.current?.scrollTo({ top: 0 });
      const dir = turn.current;
      const held = drag.current;
      turn.current = 0;
      drag.current = null;
      const ghost = dir && canSlide() && c.width ? snapshot(c) : null;
      const paint = () => {
        if (cancelled) return false;
        c.width = off.width;
        c.height = off.height;
        fitSize.current = fit;
        resize(zoomRef.current);
        c.getContext('2d')!.drawImage(off, 0, 0);
        if (dir) sheet.current?.scrollTo({ top: 0 });
      };
      if (dir) {
        // The page that turns: the old one going on, the one before going back.
        const back = dir > 0 ? cache.current.get(page - 1)?.canvas : off;
        await flip(sheet.current!, { on: dir > 0, hinge: 'left', paper: () => paperOf(sheet.current!, c, back), drag: held, undo: () => putBack(page - dir) }, paint);
      } else {
        paint();
        painted.current?.();
      }
      if (cancelled) return;
      drawn.current = page;
      if (jumped) setLate(null);
      onReady();
      if (ghost && dir) slide(c, ghost, dir);
      setPanels({ page, rects: panelsOf(c) });

      // Keep only this page and its neighbours; draw the neighbours ahead, the next one first.
      const keep = new Set([page - 1, page, page + 1]);
      for (const [n, v] of cache.current) if (!keep.has(n)) (v.canvas.width = v.canvas.height = 0), cache.current.delete(n);
      if (off.width * off.height > MAX_CANVAS_PIXELS / 2) return; // Very large zooms: no room to draw ahead.
      for (const n of [page + 1, page - 1]) if (n >= 1 && n <= pdf.numPages && !cancelled) await renderOff(n);
    };
    // A page under a finger is never covered: it has to be able to fall back.
    const waiting = setTimeout(() => {
      const c = canvas.current;
      if (c && drawn.current && drawn.current !== page && !drag.current && !holding()) setLate({ w: c.clientWidth, h: c.clientHeight });
    }, 250);
    void draw().catch(() => {
      if (cancelled) return;
      clearTimeout(waiting);
      setLate(null);
      onReady();
    });
    // The observer also reports once when it starts. Drawing then would put the new page up before a turn has its picture of the old one.
    let width = sheet.current.clientWidth;
    const ro = new ResizeObserver(([e]) => {
      const now = e!.target.clientWidth;
      if (now === width) return;
      width = now;
      void draw();
    });
    ro.observe(sheet.current);
    return () => {
      cancelled = true;
      clearTimeout(waiting);
      for (const t of tasks) t.cancel();
      ro.disconnect();
    };
  }, [pdf, page, zoom]);

  /** Sets the page's size on screen, keeping the point `spot` (a fraction of the page) at `at` as far as the page's edges allow. */
  const resize = (next: number, spot?: { fx: number; fy: number }, at?: { x: number; y: number }) => {
    const c = canvas.current;
    const el = sheet.current;
    if (!c || !el) return;
    zoomRef.current = next;
    c.style.width = `${Math.floor(fitSize.current.w * next)}px`;
    c.style.height = `${Math.floor(fitSize.current.h * next)}px`;
    if (!spot || !at) return;
    const r = c.getBoundingClientRect();
    el.scrollLeft += r.left + spot.fx * r.width - at.x;
    el.scrollTop += r.top + spot.fy * r.height - at.y;
  };
  const spotAt = (at: { x: number; y: number }) => {
    const r = canvas.current!.getBoundingClientRect();
    return { fx: (at.x - r.left) / r.width, fy: (at.y - r.top) / r.height };
  };
  const limit = (z: number) => {
    const el = sheet.current!;
    const pad = getComputedStyle(el);
    const room = el.clientHeight - parseFloat(pad.paddingTop) - parseFloat(pad.paddingBottom);
    return clampZoom(z, room / fitSize.current.h);
  };

  // Pinch zooms the page, not the app. The page is resized as the fingers move, and redrawn sharp when they lift.
  useEffect(() => {
    const el = sheet.current;
    if (!el || !pdf) return;
    let from = 1;
    let spot = { fx: 0, fy: 0 };
    const label = (z: number | null) => {
      if (!tag.current) return;
      tag.current.hidden = z === null;
      if (z !== null) tag.current.textContent = `${Math.round(z * 100)}%`;
    };
    return attachPinch(el, {
      start(at) {
        from = zoomRef.current;
        spot = spotAt(at);
      },
      move(s, at) {
        const next = limit(from * s);
        resize(next, spot, at);
        label(next);
      },
      end(s, at) {
        const next = settleZoom(limit(from * s));
        resize(next, spot, at);
        label(null);
        setZoom(next);
      },
    });
  }, [pdf]);

  useEffect(() => {
    pageRef.current = page;
    setInput(String(page));
    if (!turn.current) sheet.current?.scrollTo({ top: 0 }); // A turning page is scrolled when the new one is in place.
    if (!pdf) return;
    const progress = pdf.numPages > 1 ? (page - 1) / (pdf.numPages - 1) : 1;
    save(String(page), progress);
    savePlace(book.id, { locator: String(page), progress, label: `Page ${page} of ${pdf.numPages}` });
  }, [page, pdf, save]);

  useEffect(() => localStorage.setItem('db-pdf-night', night ? '1' : '0'), [night]);

  // The outline (the PDF's own bookmarks), resolved to page numbers once.
  useEffect(() => {
    if (!pdf || panel !== 'outline' || outline) return;
    const resolve = async (items: { title: string; dest: unknown; items: unknown[] }[], depth: number): Promise<OutlineItem[]> =>
      Promise.all(
        items.slice(0, 500).map(async (it) => {
          let target: number | null = null;
          try {
            const dest = typeof it.dest === 'string' ? await pdf.getDestination(it.dest) : (it.dest as unknown[] | null);
            if (dest?.[0]) target = (await pdf.getPageIndex(dest[0] as Parameters<PdfDoc['getPageIndex']>[0])) + 1;
          } catch {
            /* an outline entry with a broken link stays, without a page */
          }
          return { title: it.title, page: target, items: depth < 2 ? await resolve((it.items ?? []) as typeof items, depth + 1) : [] };
        }),
      );
    void pdf.getOutline().then((o) => resolve((o ?? []) as never, 0).then(setOutline), () => setOutline([]));
  }, [pdf, panel, outline]);

  const total = pdf?.numPages ?? 0;
  const go = (n: number, by: Drag | null = null) => {
    if (!total || holding()) return;
    const next = Math.min(total, Math.max(1, n));
    // Under the panel view the page changes without turning: a curl would show on top of the panels.
    if (next !== pageRef.current && !panelView) (turn.current = next > pageRef.current ? 1 : -1), (drag.current = by);
    setPage(next);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return setPanel(null);
      if ((e.target as HTMLElement)?.closest?.('input, select, textarea')) return;
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') go(pageRef.current - 1);
      if (e.key === 'ArrowRight' || e.key === 'PageDown') go(pageRef.current + 1);
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  // Panel view: opens at once with the page as it is on screen, then gets a sharper picture of the page to zoom into.
  function openPanels(start: number, rects = panels.rects) {
    const c = canvas.current;
    if (!pdf || !rects.length || !c?.width) return;
    const id = ++opening.current;
    const fit = fitSize.current;
    const sharp = Math.min(3000 / Math.max(fit.w, fit.h), Math.sqrt(MAX_CANVAS_PIXELS / (fit.w * fit.h)));
    reopen.current = null;
    setPanelView({ id, url: null, still: c, from: c.getBoundingClientRect(), width: Math.floor(fit.w * sharp), height: Math.floor(fit.h * sharp), rects, start: start < 0 ? rects.length - 1 : start });
    // The bars turn first: drawing the sharp page takes the phone a few frames, and the turn would stop for them.
    if (panelView || matchMedia('(prefers-reduced-motion: reduce)').matches) return void sharpPage(pageRef.current, id);
    const n = pageRef.current;
    turnBars(BAR_LANDED, () => id === opening.current && void sharpPage(n, id)); // Unless another page is shown by then.
  }
  async function sharpPage(n: number, id: number) {
    const p = await pdf!.getPage(n);
    const base = p.getViewport({ scale: 1 });
    const scale = Math.min(3000 / Math.max(base.width, base.height), Math.sqrt(MAX_CANVAS_PIXELS / (base.width * base.height)));
    const vp = p.getViewport({ scale });
    const c = document.createElement('canvas');
    c.width = Math.floor(vp.width);
    c.height = Math.floor(vp.height);
    const task = p.render({ canvas: c, viewport: vp });
    sharpening.current?.cancel();
    sharpening.current = task;
    const done = await task.promise.then(
      () => true,
      () => false,
    );
    const blob = done && id === opening.current ? await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.9)) : null;
    c.width = c.height = 0;
    if (!blob) return; // The page as drawn on screen stays.
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => {});
    if (id !== opening.current) return URL.revokeObjectURL(url); // Closed, or another page shown, in the meantime.
    setPanelView((v) => v && { ...v, url });
  }
  // The picture that is no longer shown is let go by the effect below.
  const closePanels = () => {
    opening.current++;
    sharpening.current?.cancel();
    reopen.current = null;
    // It glides back to the page while the bars turn over, then goes.
    const leaving = canvas.current?.getBoundingClientRect();
    if (!leaving?.width || matchMedia('(prefers-reduced-motion: reduce)').matches) return setPanelView(null);
    setPanelView((v) => v && { ...v, leaving });
    turnBars(BAR_TURN, () => setPanelView((v) => (v?.leaving ? null : v)));
  };
  // After the panel view turned the page: open the new page's panels too. A page with none (a splash page) is one panel.
  useEffect(() => {
    const dir = reopen.current;
    if (!dir || panels.page !== page) return;
    openPanels(dir > 0 ? 0 : -1, panels.rects.length ? panels.rects : [{ x: 0, y: 0, w: 1, h: 1 }]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panels, page]);
  useEffect(
    () => () => {
      if (panelView?.url) URL.revokeObjectURL(panelView.url);
    },
    [panelView],
  );

  const onSheetClick = (e: React.MouseEvent) => {
    const c = canvas.current;
    if (!c || panels.page !== page || !panels.rects.length) return;
    const r = c.getBoundingClientRect();
    const hit = panelAt(panels.rects, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
    if (hit >= 0 && !holding()) openPanels(hit);
  };

  // Swipe left or right on the page to turn it, unless the page is zoomed wider than the screen (then it scrolls).
  const goRef = useRef(go);
  goRef.current = go;
  useEffect(() => {
    const el = sheet.current;
    if (!el || !pdf) return;
    const undrag = attachDrag(window, { ready: (e) => touches(el, e) && el.scrollWidth <= el.clientWidth + 1, turn: (side, by) => goRef.current(pageRef.current + (side === 'right' ? 1 : -1), by) });
    return () => {
      undrag();
      stopFlip();
    };
  }, [pdf]);

  /** The zoom buttons keep the middle of the view in place. */
  const zoomTo = (z: number) => {
    const r = sheet.current?.getBoundingClientRect();
    if (!r || !pdf) return;
    const at = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    const next = limit(z);
    resize(next, spotAt(at), at);
    setZoom(next);
  };

  const pageText = useCallback(
    async (n: number) => {
      if (!pdf) return '';
      const hit = texts.current.get(n);
      if (hit !== undefined) return hit;
      const content = await (await pdf.getPage(n)).getTextContent();
      const text = content.items.map((i) => ('str' in i ? i.str + (i.hasEOL ? ' ' : '') : '')).join('');
      texts.current.set(n, text);
      return text;
    },
    [pdf],
  );

  const speech = useMemo<SpeechSource>(() => {
    let at = 0;
    const read = async (n: number) => {
      if (!pdf || n > pdf.numPages) return null;
      at = n;
      if (n !== pageRef.current) setPage(n);
      return sentences(await pageText(n), book.language).map((t) => ({ text: t }));
    };
    return {
      start: () => read(pageRef.current),
      async next() {
        // Skip pages with no text (scans, figures) instead of stopping.
        for (let n = at + 1; pdf && n <= pdf.numPages; n++) {
          const s = await read(n);
          if (s?.length) return s;
        }
        return null;
      },
    };
  }, [pdf, book.language, pageText]);

  const runSearch = useCallback(
    async (q: string, onHit: (h: SearchHit[]) => void, onProgress: (f: number) => void, signal: AbortSignal) => {
      if (!pdf) return;
      const needle = q.toLocaleLowerCase();
      for (let n = 1; n <= pdf.numPages && !signal.aborted; n++) {
        const text = (await pageText(n)).replace(/\s+/g, ' ');
        const lower = text.toLocaleLowerCase();
        const hits: SearchHit[] = [];
        for (let i = lower.indexOf(needle); i >= 0 && hits.length < 50; i = lower.indexOf(needle, i + needle.length)) {
          hits.push({ key: `${n}-${i}`, label: `Page ${n}`, pre: text.slice(Math.max(0, i - 40), i), match: text.slice(i, i + q.length), post: text.slice(i + q.length, i + q.length + 40), target: n });
        }
        if (hits.length) onHit(hits);
        onProgress(n / pdf.numPages);
      }
    },
    [pdf, pageText],
  );

  const bookmark = notes.find((n) => n.kind === 'bookmark' && n.locator === String(page)) ?? null;
  async function toggleBookmark() {
    if (bookmark) {
      setNotes((x) => x.filter((n) => n.id !== bookmark.id));
      await deleteNote(bookmark).catch(() => setNotes((x) => [...x, bookmark]));
      return;
    }
    const created = await addNote({ bookId: book.id, kind: 'bookmark', locator: String(page), quote: '', note: '', label: `Page ${page}`, progress: total > 1 ? (page - 1) / (total - 1) : 1 }).catch(() => null);
    if (created) setNotes((x) => [...x, created]);
  }
  const sortedNotes = [...notes].sort((a, b) => Number(a.locator) - Number(b.locator));
  const toggle = (p: typeof panel) => setPanel(panel === p ? null : p);

  return (
    <div className="pdfv" data-night={night} data-panelview={panelView ? (panelView.leaving ? 'leaving' : 'open') : undefined} data-turning={turning || undefined}>
      <div className="rtop">
        <a className="icon" href="/" onClick={link} aria-label="Back">
          <BackIcon />
        </a>
        <div className="mid">
          <b>{book.title}</b>
        </div>
        <button className="icon" type="button" aria-label="Outline, pages and bookmarks" aria-expanded={panel === 'outline' || panel === 'pages' || panel === 'notes'} onClick={() => toggle(panel === 'pages' || panel === 'notes' ? panel : 'outline')}>
          <ContentsIcon />
        </button>
        <button className="icon" type="button" aria-label="Search in book" aria-expanded={panel === 'search'} onClick={() => toggle('search')}>
          <SearchIcon />
        </button>
        <button className="icon" type="button" aria-label={bookmark ? 'Remove bookmark' : 'Bookmark this page'} aria-pressed={Boolean(bookmark)} onClick={() => void toggleBookmark()}>
          <BookmarkIcon filled={Boolean(bookmark)} />
        </button>
        {panels.page === page && panels.rects.length > 0 && (
          <button className="icon" type="button" aria-label="Read panel by panel" onClick={() => openPanels(0)}>
            <PanelsIcon />
          </button>
        )}
        <button className="icon" type="button" aria-label="Night mode" aria-pressed={night} onClick={() => setNight(!night)}>
          <MoonIcon />
        </button>
        <button className="icon" type="button" aria-label="Read aloud" aria-pressed={voice} onClick={() => setVoice(!voice)}>
          <HeadphonesIcon />
        </button>
        <button className="icon" type="button" aria-label="Book details" onClick={onInfo}>
          <InfoIcon />
        </button>
      </div>
      <div className="pbody">
        {wide && !panel && pdf && (
          <nav className="pstrip" aria-label="Pages">
            <Thumbs pdf={pdf} current={page} go={go} />
          </nav>
        )}
        {panel && (
          <aside className="pside" aria-label="Book navigation">
            {panel === 'search' ? (
              <SearchPanel
                run={runSearch}
                go={(h) => {
                  go(Number(h.target));
                  if (matchMedia('(max-width: 720px)').matches) setPanel(null);
                }}
              />
            ) : (
              <>
                <div className="seg tabs" role="group" aria-label="Show">
                  <button type="button" aria-pressed={panel === 'outline'} onClick={() => setPanel('outline')}>
                    Outline
                  </button>
                  <button type="button" aria-pressed={panel === 'pages'} onClick={() => setPanel('pages')}>
                    Pages
                  </button>
                  <button type="button" aria-pressed={panel === 'notes'} onClick={() => setPanel('notes')}>
                    Bookmarks
                  </button>
                </div>
                {panel === 'outline' && (outline === null ? <Lines n={7} label="Loading the outline" /> : outline.length ? <Outline items={outline} go={go} current={page} /> : <p className="meta pad">This PDF has no outline. Use Pages instead.</p>)}
                {panel === 'pages' && pdf && <Thumbs pdf={pdf} current={page} go={go} />}
                {panel === 'notes' && <NotesList notes={sortedNotes} bookId={book.id} canHighlight={false} go={(n) => go(Number(n.locator))} onEdit={() => {}} onDelete={(n) => void deleteNote(n).then(() => setNotes((x) => x.filter((y) => y.id !== n.id)), () => {})} />}
              </>
            )}
          </aside>
        )}
        <div className="sheet" ref={sheet} onClick={onSheetClick} data-panels={panels.page === page && panels.rects.length > 0}>
          {error ? <p className="meta">{error}</p> : <canvas ref={canvas} aria-label={`Page ${page} of ${total}`} role="img" />}
          {late && (
            <div className="blankpage" style={{ width: late.w, height: late.h }} aria-hidden="true">
              <Lines n={12} label="" />
            </div>
          )}
        </div>
        <div className="zoomtag" ref={tag} role="status" hidden />
      </div>
      {panelView && (
        <PanelView
          id={panelView.id}
          src={panelView.url}
          still={panelView.still}
          from={panelView.from}
          leaving={panelView.leaving}
          width={panelView.width}
          height={panelView.height}
          panels={panelView.rects}
          start={panelView.start}
          onClose={closePanels}
          onPastEnd={(dir) => {
            if (reopen.current) return; // Still getting the next page ready: more taps must not skip pages.
            const next = pageRef.current + dir;
            if (next < 1 || next > total) return closePanels();
            reopen.current = dir;
            go(next);
          }}
        />
      )}
      <div className="pfoot">
        {voice && pdf && <Voicebar source={speech} lang={book.language} chapters={false} book={book} place={`Page ${page}`} auto />}
        <div className="pager">
          <i className="beam" aria-hidden="true" />
          <button className="icon" type="button" aria-label="Previous page" disabled={page <= 1} onClick={() => go(page - 1)}>
            <BackIcon />
          </button>
          <form
            className="pn"
            onSubmit={(e) => {
              e.preventDefault();
              go(Number(input) || page);
            }}
          >
            <input id="pg" aria-label={`Page, of ${total}`} inputMode="numeric" enterKeyHint="go" style={{ width: `calc(${String(total).length}ch + 16px)` }} value={input} onFocus={(e) => e.target.select()} onChange={(e) => setInput(e.target.value.replace(/\D/g, '').slice(0, 5))} onBlur={() => go(Number(input) || page)} />
            <label className="of" data-late={Boolean(late) || undefined} htmlFor="pg" aria-hidden="true">
              <span>/ {total || '…'}</span>
              {late && <Spin />}
            </label>
            <span className="sr" role="status">
              {late ? `Loading page ${page}` : ''}
            </span>
          </form>
          <button className="icon" type="button" aria-label="Next page" disabled={page >= total} onClick={() => go(page + 1)}>
            <ForwardIcon />
          </button>
          <div className="zoom hide">
            <button className="icon" type="button" aria-label="Zoom out" onClick={() => zoomTo(stepZoom(zoom, -1))}>
              <MinusIcon />
            </button>
            <span aria-live="polite">{Math.round(zoom * 100)}%</span>
            <button className="icon" type="button" aria-label="Zoom in" onClick={() => zoomTo(stepZoom(zoom, 1))}>
              <PlusIcon />
            </button>
          </div>
          {zoom !== 1 && (
            <button className="icon round" type="button" aria-label="Reset zoom" title="Reset zoom" onClick={() => zoomTo(1)}>
              <FitIcon />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Outline({ items, go, current, depth = 0 }: { items: OutlineItem[]; go: (n: number) => void; current: number; depth?: number }) {
  return (
    <div className="toc">
      {items.map((it, i) => (
        <div key={i}>
          <button type="button" className={depth ? `sub${Math.min(depth, 2)}` : undefined} disabled={it.page === null} aria-current={it.page === current} onClick={() => it.page && go(it.page)}>
            <span>{it.title}</span>
            {it.page && <span className="meta">{it.page}</span>}
          </button>
          {it.items.length > 0 && <Outline items={it.items} go={go} current={current} depth={depth + 1} />}
        </div>
      ))}
    </div>
  );
}

/** Page thumbnails, drawn only when they scroll into view, one at a time. */
function Thumbs({ pdf, current, go }: { pdf: PdfDoc; current: number; go: (n: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const queue: HTMLCanvasElement[] = [];
    let busy = false;
    let live = true;
    const pump = async () => {
      if (busy) return;
      busy = true;
      while (live && queue.length) {
        const c = queue.shift()!;
        const p = await pdf.getPage(Number(c.dataset.page));
        const vp = p.getViewport({ scale: (110 / p.getViewport({ scale: 1 }).width) * Math.min(devicePixelRatio, 2) });
        c.width = Math.floor(vp.width);
        c.height = Math.floor(vp.height);
        await p.render({ canvas: c, viewport: vp }).promise.catch(() => {});
        c.dataset.drawn = '';
      }
      busy = false;
    };
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        io.unobserve(e.target);
        queue.push(e.target as HTMLCanvasElement);
      }
      void pump();
    }, { root: box.current, rootMargin: '200px' });
    box.current?.querySelectorAll('canvas').forEach((c) => io.observe(c));
    box.current?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'center' });
    return () => {
      live = false;
      io.disconnect();
    };
  }, [pdf]);
  useEffect(() => void box.current?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' }), [current]);
  const pages = Array.from({ length: Math.min(pdf.numPages, 2000) }, (_, i) => i + 1);
  return (
    <div className="thumbs" ref={box}>
      {pages.map((n) => (
        <button key={n} type="button" aria-label={`Page ${n}`} aria-current={n === current} onClick={() => go(n)}>
          <canvas data-page={n} width={110} height={150} />
          <span>{n}</span>
        </button>
      ))}
    </div>
  );
}

/** A copy of what a canvas shows, placed exactly over it, for the outgoing half of a page turn. */
function paperOf(sheet: HTMLElement, c: HTMLCanvasElement, img?: HTMLCanvasElement): Paper {
  const s = sheet.getBoundingClientRect();
  const r = c.getBoundingClientRect();
  const y = Math.max(r.top, s.top);
  const filter = getComputedStyle(c).filter;
  return { x: r.left - s.left, y: y - s.top, w: r.width, h: Math.min(r.bottom, s.bottom) - y, color: filter === 'none' ? '#fff' : '#191919', img, imgY: r.top - y, imgH: r.height, filter };
}

function snapshot(c: HTMLCanvasElement): HTMLCanvasElement {
  const g = document.createElement('canvas');
  g.width = c.width;
  g.height = c.height;
  g.getContext('2d')!.drawImage(c, 0, 0);
  g.className = 'ghost';
  g.style.width = c.style.width;
  g.style.height = c.style.height;
  g.style.left = `${c.offsetLeft}px`;
  g.style.top = `${c.offsetTop}px`;
  c.parentElement!.append(g);
  return g;
}

/** Page turn: the old page slides away and fades, the new one slides in from the side it comes from. */
function slide(c: HTMLCanvasElement, ghost: HTMLCanvasElement, dir: 1 | -1) {
  const timing = { duration: 280, easing: 'cubic-bezier(.2,.8,.2,1)' };
  ghost.animate([{ transform: 'none', opacity: 1 }, { transform: `translateX(${-dir * 30}%)`, opacity: 0 }], { ...timing, fill: 'forwards' }).finished.then(
    () => ghost.remove(),
    () => ghost.remove(),
  );
  c.animate([{ transform: `translateX(${dir * 30}%)`, opacity: 0 }, { transform: 'none', opacity: 1 }], timing);
}
