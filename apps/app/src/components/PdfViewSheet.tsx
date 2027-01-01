import { useEffect, useRef, useState } from 'react';
import { CloseIcon, CropIcon, PageIcon, ScrollIcon, TwoPagesIcon } from '../icons';
import type { PdfDoc } from '../lib/pdf';
import { cropped, WHOLE, type Area } from '../lib/pdfview';
import { Switch } from './TextPanel';

export type PdfView = 'page' | 'two' | 'scroll';
export interface Trim {
  on: boolean;
  /** Set by hand. Missing: found page by page. */
  area?: Area;
}
const VIEWS: [PdfView, string, () => React.ReactNode][] = [
  ['page', 'Page', PageIcon],
  ['two', 'Two', TwoPagesIcon],
  ['scroll', 'Scroll', ScrollIcon],
];

export function PdfViewSheet({ view, onView, trim, onTrim, onArea, night, onNight, onClose }: { view: PdfView; onView: (v: PdfView) => void; trim: Trim; onTrim: (t: Trim) => void; onArea: () => void; night: boolean; onNight: () => void; onClose: () => void }) {
  return (
    <div className="pop right" role="dialog" aria-labelledby="pv-h">
      <div className="sheethead">
        <h2 id="pv-h">View</h2>
        <button className="icon" type="button" aria-label="Close" onClick={onClose}>
          <CloseIcon />
        </button>
      </div>
      <div className="row">
        <div className="seg" role="group" aria-label="Pages">
          {VIEWS.map(([id, label, Icon]) => (
            <button key={id} type="button" aria-pressed={view === id} onClick={() => onView(id)}>
              <Icon />
              {label}
            </button>
          ))}
        </div>
      </div>
      <Switch label="Trim margins" hint={trim.area ? 'Shows the area you set' : 'Finds the text and fills the screen with it'} on={trim.on} onFlip={() => onTrim({ ...trim, on: !trim.on })} />
      {trim.on && (
        <div className="acts tight">
          <button type="button" className="btn line" onClick={onArea}>
            <CropIcon />
            Set the area yourself
          </button>
          {trim.area && (
            <button type="button" className="btn line" onClick={() => onTrim({ on: true })}>
              Automatic
            </button>
          )}
        </div>
      )}
      <Switch label="Night" hint="Light text on a dark page" on={night} onFlip={onNight} />
    </div>
  );
}

const CORNERS = [
  ['Top left', 0, 0],
  ['Top right', 1, 0],
  ['Bottom left', 0, 1],
  ['Bottom right', 1, 1],
] as const;
const LEAST = 0.2;

/** The whole page with a frame to drag. The frame is then used for every page of this book. */
export function CropDialog({ pdf, page, start, onUse, onClose }: { pdf: PdfDoc; page: number; start: Area; onUse: (a: Area) => void; onClose: () => void }) {
  const [area, setArea] = useState(start);
  const canvas = useRef<HTMLCanvasElement>(null);
  const held = useRef<readonly [string, 0 | 1, 0 | 1] | null>(null);
  useEffect(() => {
    let live = true;
    void pdf.getPage(page).then(async (p) => {
      const { viewport, width, height } = cropped(p, 1000 / p.getViewport({ scale: 1 }).width, WHOLE);
      const c = canvas.current;
      if (!live || !c) return;
      c.width = Math.round(width);
      c.height = Math.round(height);
      await p.render({ canvas: c, viewport }).promise;
    }).catch(() => {});
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', esc);
    return () => {
      live = false;
      removeEventListener('keydown', esc);
    };
  }, [pdf, page, onClose]);

  const move = (right: number, low: number, x: number, y: number) =>
    setArea((a) => {
      const [x1, y1] = [a.x + a.w, a.y + a.h];
      const l = right ? a.x : Math.min(x1 - LEAST, Math.max(0, x));
      const r = right ? Math.max(a.x + LEAST, Math.min(1, x)) : x1;
      const t = low ? a.y : Math.min(y1 - LEAST, Math.max(0, y));
      const b = low ? Math.max(a.y + LEAST, Math.min(1, y)) : y1;
      return { x: l, y: t, w: r - l, h: b - t };
    });
  const pc = (v: number) => `${v * 100}%`;
  return (
    <div className="dialog" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="panel cropper" role="dialog" aria-modal="true" aria-labelledby="cr-h">
        <h2 id="cr-h">Drag the corners</h2>
        <div
          className="cropbox"
          onPointerMove={(e) => {
            if (!held.current) return;
            const r = e.currentTarget.getBoundingClientRect();
            move(held.current[1], held.current[2], (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
          }}
          onPointerUp={() => (held.current = null)}
          onPointerCancel={() => (held.current = null)}
        >
          <canvas ref={canvas} aria-hidden="true" />
          <div className="cropclip">
            <span className="cropframe" style={{ left: pc(area.x), top: pc(area.y), width: pc(area.w), height: pc(area.h) }} />
          </div>
          {CORNERS.map((c) => {
            const [name, right, low] = c;
            const x = area.x + right * area.w;
            const y = area.y + low * area.h;
            return (
              <button
                key={name}
                type="button"
                className="corner"
                aria-label={`${name} corner. Arrow keys move it.`}
                style={{ left: pc(x), top: pc(y) }}
                onPointerDown={(e) => {
                  held.current = c;
                  e.currentTarget.parentElement!.setPointerCapture(e.pointerId);
                }}
                onKeyDown={(e) => {
                  const by = { ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.01], ArrowDown: [0, 0.01] }[e.key];
                  if (!by) return;
                  e.preventDefault();
                  e.stopPropagation();
                  move(right, low, x + by[0]!, y + by[1]!);
                }}
              />
            );
          })}
        </div>
        <div className="book-actions">
          <button type="button" className="btn pri" onClick={() => onUse(area)}>
            Use this area
          </button>
          <button type="button" className="btn line" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
