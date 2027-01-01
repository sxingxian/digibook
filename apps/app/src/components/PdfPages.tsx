import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { Note } from '../lib/library';
import { isComic, isRtl } from '../lib/comic';
import type { PdfDoc } from '../lib/pdf';
import { cropped, spreadOf, WHOLE, type Area, type Crops } from '../lib/pdfview';
import { PdfText, type Picked, type Shown } from './PdfText';

const GAP = 14;
const MAX_PIXELS = 6_000_000;

interface Common {
  pdf: PdfDoc;
  zoom: number;
  notes: Note[];
  onPick: (p: Picked | null) => void;
  onNote: (n: Note, at: DOMRect) => void;
}

/** One page: its picture, drawn while `near` (on screen or about to be), and its text. */
function PageBox({ page, near, pdf, zoom, notes, onPick, onNote, onDrawn }: Common & { page: Shown; near: boolean; onDrawn?: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { n, scale, crop } = page;
  const drawn = useRef(onDrawn);
  drawn.current = onDrawn;
  useEffect(() => {
    const c = canvas.current;
    if (!near || !c) return;
    let task: { cancel(): void } | null = null;
    let live = true;
    void (async () => {
      const p = await pdf.getPage(n);
      const size = cropped(p, scale * zoom, crop);
      const dpr = Math.min(devicePixelRatio, Math.sqrt(MAX_PIXELS / (size.width * size.height)));
      const sharp = cropped(p, scale * zoom * dpr, crop);
      if (!live) return;
      // Drawn off screen first: the page keeps its old picture until the new one is ready.
      const off = document.createElement('canvas');
      off.width = Math.floor(sharp.width);
      off.height = Math.floor(sharp.height);
      const t = p.render({ canvas: off, viewport: sharp.viewport });
      task = t;
      await t.promise;
      if (live) {
        c.width = off.width;
        c.height = off.height;
        c.getContext('2d')!.drawImage(off, 0, 0);
        drawn.current?.();
      }
      off.width = off.height = 0;
    })().catch(() => live && drawn.current?.());
    return () => {
      live = false;
      task?.cancel();
    };
  }, [near, pdf, n, scale, zoom, crop.x, crop.y, crop.w, crop.h]);
  // Far away: let the picture go, or a long book would fill the phone's memory.
  useEffect(() => {
    const c = canvas.current;
    if (!near && c) c.width = c.height = 0;
  }, [near]);
  return (
    <div className="pbox" data-page={n} style={{ width: `calc(var(--z,1) * ${page.w}px)`, height: `calc(var(--z,1) * ${page.h}px)` }}>
      <canvas ref={canvas} role="img" aria-label={`Page ${n}`} />
      {near && <PdfText pdf={pdf} page={page} notes={notes} onPick={onPick} onNote={onNote} />}
    </div>
  );
}

/** Two pages side by side, or all pages under each other. */
export function PdfPages({
  view,
  page,
  onPage,
  sheet,
  crops,
  maxWidth,
  onFit,
  onReady,
  ...rest
}: Common & { view: 'two' | 'scroll'; page: number; onPage: (n: number) => void; sheet: RefObject<HTMLDivElement | null>; crops: Crops | null; maxWidth: number; onFit: (size: { w: number; h: number }) => void; onReady: () => void }) {
  const { pdf } = rest;
  const total = pdf.numPages;
  const [room, setRoom] = useState<{ w: number; h: number } | null>(null);
  const [sizes, setSizes] = useState<Map<number, { w: number; h: number; crop: Area }>>(new Map());
  const [near, setNear] = useState<Set<number>>(new Set([page]));
  const list = useRef<HTMLDivElement>(null);
  const seen = useRef(0);
  /** Where a jump ended. The last pages can't all reach the top, so a jump says itself which page it is on. */
  const landed = useRef(-1);

  useEffect(() => {
    const el = sheet.current!;
    const measure = () => {
      const s = getComputedStyle(el);
      const w = el.clientWidth - 2 * parseFloat(s.paddingLeft);
      const h = el.clientHeight - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom);
      setRoom((r) => (r && Math.abs(r.w - w) < 1 && Math.abs(r.h - h) < 1 ? r : { w, h }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [sheet]);

  // Sizes: first the pages around this one, then the rest little by little, so the list has its true height.
  useEffect(() => {
    let live = true;
    setSizes(new Map());
    seen.current = 0;
    const size = async (n: number) => {
      const p = await pdf.getPage(n);
      const v = p.getViewport({ scale: 1 });
      return [n, { w: v.width, h: v.height, crop: crops ? await crops.get(n) : WHOLE }] as const;
    };
    void (async () => {
      const order = Array.from({ length: total }, (_, i) => i + 1).sort((a, b) => Math.abs(a - page) - Math.abs(b - page));
      // Finding margins draws each page, and a comic unpacks each picture, so both are done only near the reader.
      const near = view === 'two' || crops || isComic(pdf);
      const span = near ? 5 : 40;
      for (let i = 0; i < order.length && live; i += span) {
        const some = await Promise.all(order.slice(i, i + span).map(size));
        if (!live) return;
        setSizes((m) => new Map([...m, ...some]));
        if (near) return;
      }
    })().catch(() => {});
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdf, crops, view]);
  // The pages that come near later.
  const want = view === 'two' ? [page - 2, page - 1, page, page + 1, page + 2, page + 3] : [...near];
  const missing = want.filter((n) => n >= 1 && n <= total && !sizes.has(n)).join();
  useEffect(() => {
    if (!missing || !sizes.size) return;
    let live = true;
    void Promise.all(
      missing.split(',').map(async (s) => {
        const v = (await pdf.getPage(Number(s))).getViewport({ scale: 1 });
        return [Number(s), { w: v.width, h: v.height, crop: crops ? await crops.get(Number(s)) : WHOLE }] as const;
      }),
    ).then((some) => live && setSizes((m) => new Map([...m, ...some])), () => {});
    return () => {
      live = false;
    };
  }, [missing, sizes.size, pdf, crops]);

  const guess = sizes.get(page) ?? [...sizes.values()][0];
  const shown = (n: number, pair = 1): Shown | null => {
    const s = sizes.get(n) ?? guess;
    if (!s || !room) return null;
    const w = s.w * s.crop.w;
    const h = s.h * s.crop.h;
    const wide = Math.min(maxWidth, (room.w - GAP * (pair - 1)) / pair) / w;
    // Two pages are there to be seen whole; one under the other are as wide as the screen.
    const scale = Math.max(0.05, view === 'two' ? Math.min(wide, room.h / h) : wide);
    return { n, w: w * scale, h: h * scale, scale, crop: s.crop };
  };

  const here = shown(page, view === 'two' ? 2 : 1);
  useLayoutEffect(() => {
    if (here) onFit({ w: view === 'two' ? here.w * 2 + GAP : here.w, h: here.h });
  });

  // Which pages are near, and which one is being read.
  const ready = Boolean(room && guess);
  useEffect(() => {
    const el = sheet.current;
    if (view !== 'scroll' || !ready || !el || !list.current) return;
    const io = new IntersectionObserver(
      (entries) =>
        setNear((s) => {
          const next = new Set(s);
          for (const e of entries) next[e.isIntersecting ? 'add' : 'delete'](Number((e.target as HTMLElement).dataset.page));
          return next;
        }),
      { root: el, rootMargin: '80% 0px' },
    );
    for (const c of list.current.children) io.observe(c);
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (Math.abs(el.scrollTop - landed.current) < 2) return;
        landed.current = -1;
        const box = el.getBoundingClientRect();
        const hit = document.elementsFromPoint(box.left + box.width / 2, box.top + box.height * 0.25).find((x) => (x as HTMLElement).dataset?.page) as HTMLElement | undefined;
        const end = el.scrollTop > 0 && el.scrollTop + el.clientHeight > el.scrollHeight - 2;
        const n = end ? total : Number(hit?.dataset.page);
        if (!n || n === seen.current) return;
        seen.current = n;
        onPage(n);
      });
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      io.disconnect();
      el.removeEventListener('scroll', onScroll);
    };
  }, [view, ready, sheet, onPage, total]);

  // Asked for another page (the bar, a search result, a note): go there. A page reached by scrolling is there already.
  useLayoutEffect(() => {
    if (view !== 'scroll' || !ready || seen.current === page) return;
    seen.current = page;
    const el = sheet.current!;
    const box = list.current!.children[page - 1];
    if (!box) return;
    el.scrollTop += box.getBoundingClientRect().top - el.getBoundingClientRect().top - parseFloat(getComputedStyle(el).paddingTop);
    landed.current = el.scrollTop;
  }, [view, ready, page, sheet, sizes]);
  useEffect(() => {
    if (view === 'two') sheet.current?.scrollTo({ top: 0 });
  }, [view, page, sheet]);

  if (!ready) return null;
  if (view === 'scroll') {
    return (
      <div className="plist" ref={list}>
        {Array.from({ length: total }, (_, i) => {
          const s = shown(i + 1)!;
          return <PageBox key={i} {...rest} page={s} near={near.has(i + 1)} onDrawn={i + 1 === page ? onReady : undefined} />;
        })}
      </div>
    );
  }
  // The spreads before and after are drawn too, unseen, so turning is instant.
  const now = spreadOf(page, total);
  const all = [now[0]! > 1 ? spreadOf(now[0]! - 1, total) : [], now, now.at(-1)! < total ? spreadOf(now.at(-1)! + 1, total) : []].filter((s) => s.length);
  return (
    <>
      {all.map((s) => (
        <div key={s[0]} className="spread" data-rtl={isRtl(pdf) || undefined} hidden={s !== now}>
          {s.map((n) => (
            <PageBox key={n} {...rest} page={shown(n, 2)!} near={sizes.has(n)} onDrawn={n === page ? onReady : undefined} />
          ))}
        </div>
      ))}
    </>
  );
}
