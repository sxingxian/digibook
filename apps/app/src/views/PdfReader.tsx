import { useEffect, useMemo, useRef, useState } from 'react';
import { Voicebar } from '../components/Voicebar';
import { BackIcon, ForwardIcon, HeadphonesIcon, InfoIcon, MinusIcon, MoonIcon, PlusIcon } from '../icons';
import type { OpenedBook } from '../lib/books';
import { loadPdf, type PdfDoc } from '../lib/pdf';
import { useProgressSaver } from '../lib/progress';
import { sentences, type SpeechSource } from '../lib/voice';
import { link } from '../router';

const ZOOMS = [0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];

/** One page at a time, drawn to a canvas. Fit width by default; zoom steps; night mode inverts the page. */
export function PdfReader({ book, onInfo }: { book: OpenedBook; onInfo: () => void }) {
  const [pdf, setPdf] = useState<PdfDoc | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(() => Math.max(1, Number(book.locator) || 1));
  const [input, setInput] = useState(String(page));
  const [zoom, setZoom] = useState<number | 'fit'>('fit');
  const [shown, setShown] = useState(1);
  const [night, setNight] = useState(() => localStorage.getItem('db-pdf-night') === '1');
  const [voice, setVoice] = useState(false);
  const sheet = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const pageRef = useRef(page);
  const save = useProgressSaver(book.id);

  useEffect(() => {
    let doc: PdfDoc | null = null;
    let cancelled = false;
    book.file
      .arrayBuffer()
      .then(loadPdf)
      .then((d) => {
        doc = d;
        if (cancelled) return void d.loadingTask.destroy();
        setPdf(d);
        setPage((p) => Math.min(p, d.numPages));
      })
      .catch(() => setError("This PDF couldn't be opened. The file may be damaged."));
    return () => {
      cancelled = true;
      void doc?.loadingTask.destroy();
    };
  }, [book]);

  // Draw the current page whenever the page, zoom or available width changes.
  useEffect(() => {
    if (!pdf || !canvas.current || !sheet.current) return;
    let task: { cancel(): void; promise: Promise<void> } | null = null;
    let cancelled = false;
    const draw = async () => {
      const p = await pdf.getPage(page);
      if (cancelled) return;
      const base = p.getViewport({ scale: 1 });
      const avail = sheet.current!.clientWidth - 2 * parseFloat(getComputedStyle(sheet.current!).paddingLeft);
      const scale = zoom === 'fit' ? Math.max(0.3, avail / base.width) : zoom;
      setShown(scale);
      const vp = p.getViewport({ scale: scale * devicePixelRatio });
      const c = canvas.current!;
      c.width = Math.floor(vp.width);
      c.height = Math.floor(vp.height);
      c.style.width = `${Math.floor(vp.width / devicePixelRatio)}px`;
      c.style.height = `${Math.floor(vp.height / devicePixelRatio)}px`;
      task = p.render({ canvas: c, viewport: vp });
      await task.promise.catch(() => {});
    };
    void draw();
    const ro = new ResizeObserver(() => zoom === 'fit' && void draw());
    ro.observe(sheet.current);
    return () => {
      cancelled = true;
      task?.cancel();
      ro.disconnect();
    };
  }, [pdf, page, zoom]);

  useEffect(() => {
    pageRef.current = page;
    setInput(String(page));
    sheet.current?.scrollTo({ top: 0 });
    if (pdf) save(String(page), pdf.numPages > 1 ? (page - 1) / (pdf.numPages - 1) : 1);
  }, [page, pdf, save]);

  useEffect(() => localStorage.setItem('db-pdf-night', night ? '1' : '0'), [night]);

  const total = pdf?.numPages ?? 0;
  const go = (n: number) => total && setPage(Math.min(total, Math.max(1, n)));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.('input, select, textarea')) return;
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') go(pageRef.current - 1);
      if (e.key === 'ArrowRight' || e.key === 'PageDown') go(pageRef.current + 1);
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  const stepZoom = (dir: 1 | -1) => {
    const cur = zoom === 'fit' ? shown : zoom;
    const next = dir > 0 ? ZOOMS.find((z) => z > cur + 0.01) : [...ZOOMS].reverse().find((z) => z < cur - 0.01);
    if (next) setZoom(next);
  };

  const speech = useMemo<SpeechSource>(() => {
    let at = 0;
    const read = async (n: number) => {
      if (!pdf || n > pdf.numPages) return null;
      at = n;
      if (n !== pageRef.current) setPage(n);
      const content = await (await pdf.getPage(n)).getTextContent();
      const text = content.items.map((i) => ('str' in i ? i.str + (i.hasEOL ? ' ' : '') : '')).join('');
      return sentences(text, book.language).map((t) => ({ text: t }));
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
  }, [pdf, book.language]);

  return (
    <div className="pdfv" data-night={night}>
      <div className="ptool">
        <a className="icon" href="/" onClick={link} aria-label="Back to library">
          <BackIcon />
        </a>
        <span className="ttl2">{book.title}</span>
        <span className="sp" />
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
          <label className="sr" htmlFor="pg">
            Page
          </label>
          <input id="pg" inputMode="numeric" value={input} onChange={(e) => setInput(e.target.value.replace(/\D/g, '').slice(0, 5))} onBlur={() => go(Number(input) || page)} />
          <span>of {total || '…'}</span>
        </form>
        <button className="icon" type="button" aria-label="Next page" disabled={page >= total} onClick={() => go(page + 1)}>
          <ForwardIcon />
        </button>
        <button className="icon hide" type="button" aria-label="Zoom out" onClick={() => stepZoom(-1)}>
          <MinusIcon />
        </button>
        <span className="hide" style={{ minWidth: 44, textAlign: 'center' }}>
          {Math.round(shown * 100)}%
        </span>
        <button className="icon hide" type="button" aria-label="Zoom in" onClick={() => stepZoom(1)}>
          <PlusIcon />
        </button>
        <button className="btn hide" type="button" aria-pressed={zoom === 'fit'} onClick={() => setZoom('fit')}>
          Fit width
        </button>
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
      <div className="sheet" ref={sheet}>
        {error ? <p className="meta">{error}</p> : <canvas ref={canvas} aria-label={`Page ${page} of ${total}`} role="img" />}
      </div>
      <div>
        {voice && <Voicebar source={speech} lang={book.language} chapters={false} />}
      </div>
    </div>
  );
}
