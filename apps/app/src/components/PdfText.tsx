import { useEffect, useMemo, useRef } from 'react';
import { NOTE_COLORS, type Note } from '../lib/library';
import type { PdfDoc } from '../lib/pdf';
import { boxesOf, lines, pageOf, type Area } from '../lib/pdfview';
import { nearby, type Near } from '../lib/words';

export interface Shown {
  n: number;
  /** Size on screen at zoom 1. The zoom itself is the --z of the sheet around it. */
  w: number;
  h: number;
  /** Screen pixels for each unit of the PDF, at zoom 1. */
  scale: number;
  crop: Area;
}
export interface Picked {
  n: number;
  boxes: Area[];
  text: string;
  near: Near;
  at: DOMRect;
}

const around = (r: DOMRect[]) => {
  const [x, y] = [Math.min(...r.map((q) => q.left)), Math.min(...r.map((q) => q.top))];
  return new DOMRect(x, y, Math.max(...r.map((q) => q.right)) - x, Math.max(...r.map((q) => q.bottom)) - y);
};

/** Over a page's picture: its text, unseen but selectable, and the reader's highlights. */
export function PdfText({ pdf, page, notes, onPick, onNote }: { pdf: PdfDoc; page: Shown; notes: Note[]; onPick: (p: Picked | null) => void; onNote: (n: Note, at: DOMRect) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const { n, crop } = page;
  const marks = useMemo(() => notes.filter((x) => x.kind === 'highlight' && pageOf(x.locator) === n).map((note) => ({ note, boxes: boxesOf(note.locator) })), [notes, n]);
  const pick = useRef(onPick);
  pick.current = onPick;

  useEffect(() => {
    const el = layer.current!;
    let stop: (() => void) | null = null;
    let live = true;
    void (async () => {
      const [{ TextLayer }, p] = await Promise.all([import('pdfjs-dist'), pdf.getPage(n)]);
      const textContentSource = await p.getTextContent();
      if (!live || !textContentSource.items.length) return;
      const t = new TextLayer({ textContentSource, container: el, viewport: p.getViewport({ scale: 1 }) });
      stop = () => t.cancel();
      await t.render();
    })().catch(() => {}); // Without its text a page can still be read.
    return () => {
      live = false;
      stop?.();
      el.replaceChildren();
    };
  }, [pdf, n]);

  // A finished selection. Phones report only that it changed, so a pause counts as finished there.
  useEffect(() => {
    const el = layer.current!;
    let timer: ReturnType<typeof setTimeout>;
    let down = false;
    const read = () => {
      const sel = getSelection();
      const r = sel?.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0) : null;
      if (!sel || !r || !el.contains(r.startContainer)) return;
      const whole = el.getBoundingClientRect();
      const rects = [...r.getClientRects()].filter((q) => q.width > 0 && q.left < whole.right && q.top < whole.bottom && q.bottom > whole.top && q.width < whole.width * 0.99);
      const text = sel.toString().replace(/\s+/g, ' ').trim();
      const clip = (v: number) => Math.min(1, Math.max(0, v));
      const boxes = lines(
        rects.map((q) => {
          const x = clip((q.left - whole.left) / whole.width);
          const y = clip((q.top - whole.top) / whole.height);
          return { x, y, w: clip((q.right - whole.left) / whole.width) - x, h: clip((q.bottom - whole.top) / whole.height) - y };
        }),
      );
      if (text && boxes.length) pick.current({ n, boxes, text: text.slice(0, 4000), near: nearby(r, null, el), at: around(rects) });
    };
    const soon = (ms: number) => (clearTimeout(timer), (timer = setTimeout(read, ms)));
    const onDown = () => void (down = true);
    const onUp = () => ((down = false), soon(10));
    const onChange = () => {
      if (getSelection()?.isCollapsed) return void (clearTimeout(timer), pick.current(null));
      if (!down) soon(450);
    };
    const lost = () => ((down = false), soon(450));
    addEventListener('pointerdown', onDown);
    addEventListener('pointerup', onUp);
    addEventListener('pointercancel', lost);
    document.addEventListener('selectionchange', onChange);
    return () => {
      clearTimeout(timer);
      removeEventListener('pointerdown', onDown);
      removeEventListener('pointerup', onUp);
      removeEventListener('pointercancel', lost);
      document.removeEventListener('selectionchange', onChange);
    };
  }, [n]);

  const onClick = (e: React.MouseEvent) => {
    if (!getSelection()?.isCollapsed) return e.stopPropagation(); // A selection, not a tap on a comic panel.
    const r = layer.current!.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    const hit = marks.find((m) => m.boxes.some((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h));
    if (!hit) return;
    e.stopPropagation();
    onNote(hit.note, around(hit.boxes.map((b) => new DOMRect(r.left + b.x * r.width, r.top + b.y * r.height, b.w * r.width, b.h * r.height))));
  };

  const px = (v: number) => `calc(var(--z,1) * ${v}px)`;
  return (
    <div ref={box} className="ptext" onClick={onClick} style={{ width: px(page.w), height: px(page.h), '--total-scale-factor': `calc(var(--z,1) * ${page.scale})` } as React.CSSProperties}>
      <div className="pmarks" style={{ left: px((-crop.x / crop.w) * page.w), top: px((-crop.y / crop.h) * page.h), width: px(page.w / crop.w), height: px(page.h / crop.h) }}>
        {marks.map((m) => m.boxes.map((b, i) => <i key={`${m.note.id}-${i}`} style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%`, background: NOTE_COLORS[m.note.color ?? 'yellow'] }} />))}
      </div>
      <div ref={layer} className="textLayer" style={{ left: px((-crop.x / crop.w) * page.w), top: px((-crop.y / crop.h) * page.h) }} />
    </div>
  );
}
