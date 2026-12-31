import { useState } from 'react';
import { CloseIcon, PageIcon, ScrollIcon } from '../icons';

/** How a book's text looks: the choices, their defaults, and the controls. Used in the EPUB reader and in Settings. */
export type PageTheme = 'cover' | 'paper' | 'sepia' | 'night' | 'black';
export type Font = 'book' | 'literata' | 'garamond' | 'source' | 'inter' | 'atkinson';
export interface ReadingPrefs {
  theme: PageTheme;
  size: number;
  spacing: number;
  font: Font;
  flow: 'paginated' | 'scrolled';
  /** Space beside the text, in percent of the page. */
  margin: number;
  /** Even right edge. Off leaves it to the book. */
  justify: boolean;
  hyphens: boolean;
  awake: boolean;
}
export const MIN_SIZE = 14;
export const MAX_SIZE = 30;
export const READING_DEFAULTS: ReadingPrefs = { theme: 'cover', size: 19, spacing: 1.6, font: 'book', flow: 'paginated', margin: 6, justify: false, hyphens: false, awake: false };
export const FONTS: Record<Font, string> = { book: "Book's own", literata: 'Literata', garamond: 'EB Garamond', source: 'Source Serif', inter: 'Inter', atkinson: 'Atkinson Hyperlegible' };
export const THEMES: [PageTheme, string, string, string][] = [
  ['cover', 'Cover', 'var(--g)', 'var(--i)'],
  ['paper', 'Paper', '#FAFAF7', '#1d1d22'],
  ['sepia', 'Sepia', '#F3EAD8', '#3b2f22'],
  ['night', 'Night', '#14161D', '#D9D8E0'],
  ['black', 'Black', '#000000', '#C9C8D0'],
];

type Set = (p: Partial<ReadingPrefs>) => void;

export function PageColours({ value, onPick }: { value: PageTheme; onPick: (t: PageTheme) => void }) {
  return (
    <div className="pages" role="group" aria-label="Page colour">
      {THEMES.map(([id, label, bg, ink]) => (
        <button key={id} type="button" aria-pressed={value === id} style={{ background: bg, color: ink }} onClick={() => onPick(id)}>
          {label}
        </button>
      ))}
    </div>
  );
}

export function FontPicker({ id, value, onPick }: { id: string; value: Font; onPick: (f: Font) => void }) {
  return (
    <select id={id} value={value} onChange={(e) => onPick(e.target.value as Font)}>
      {(Object.keys(FONTS) as Font[]).map((f) => (
        <option key={f} value={f}>
          {FONTS[f]}
        </option>
      ))}
    </select>
  );
}

export function FlowPicker({ value, set }: { value: ReadingPrefs['flow']; set: Set }) {
  return (
    <div className="seg" role="group" aria-label="Pages or scroll">
      <button type="button" aria-pressed={value === 'paginated'} onClick={() => set({ flow: 'paginated' })}>
        <PageIcon />
        Pages
      </button>
      <button type="button" aria-pressed={value === 'scrolled'} onClick={() => set({ flow: 'scrolled' })}>
        <ScrollIcon />
        Scroll
      </button>
    </div>
  );
}

export function Switch({ label, hint, on, onFlip }: { label: string; hint?: string; on: boolean; onFlip: () => void }) {
  return (
    <div className="li">
      <div className="tx">
        <p>{label}</p>
        {hint && <span>{hint}</span>}
      </div>
      <button className="sw2" type="button" role="switch" aria-checked={on} aria-label={label} onClick={onFlip} />
    </div>
  );
}

function Slider({ id, label, min, max, step, value, onChange }: { id: string; label: string; min: number; max: number; step: number; value: number; onChange: (n: number) => void }) {
  return (
    <div className="row">
      <h4>
        <label htmlFor={id}>{label}</label>
      </h4>
      <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  );
}

/** Margins, spacing and edges: the same rows in a book and in Settings. */
export function LayoutRows({ prefs, set }: { prefs: ReadingPrefs; set: Set }) {
  return (
    <>
      <Slider id="mg" label="Margins" min={2} max={24} step={2} value={prefs.margin} onChange={(margin) => set({ margin })} />
      <Slider id="lh" label="Line spacing" min={1.2} max={2.2} step={0.1} value={prefs.spacing} onChange={(spacing) => set({ spacing })} />
      <Switch label="Even edges" on={prefs.justify} onFlip={() => set({ justify: !prefs.justify })} />
      <Switch label="Hyphens" on={prefs.hyphens} onFlip={() => set({ hyphens: !prefs.hyphens })} />
      <Switch label="Keep screen on" hint="While a book is open" on={prefs.awake} onFlip={() => set({ awake: !prefs.awake })} />
    </>
  );
}

const TABS = ['Colour', 'Type', 'Layout'] as const;

export function TextPanel({ prefs, set, onClose }: { prefs: ReadingPrefs; set: Set; onClose: () => void }) {
  const [tab, setTab] = useState<(typeof TABS)[number]>('Colour');
  return (
    <div className="pop right" role="dialog" aria-label="Text and page">
      <div className="sheethead">
        <div className="seg" role="group" aria-label="Show">
          {TABS.map((t) => (
            <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)}>
              {t}
            </button>
          ))}
        </div>
        <button className="icon" type="button" aria-label="Close" onClick={onClose}>
          <CloseIcon />
        </button>
      </div>
      {tab === 'Colour' && <PageColours value={prefs.theme} onPick={(theme) => set({ theme })} />}
      {tab === 'Type' && (
        <>
          <Slider id="fs" label="Text size" min={MIN_SIZE} max={MAX_SIZE} step={1} value={prefs.size} onChange={(size) => set({ size })} />
          <div className="row">
            <h4>
              <label htmlFor="ff">Font</label>
            </h4>
            <FontPicker id="ff" value={prefs.font} onPick={(font) => set({ font })} />
          </div>
        </>
      )}
      {tab === 'Layout' && (
        <>
          <div className="row">
            <FlowPicker value={prefs.flow} set={set} />
          </div>
          <LayoutRows prefs={prefs} set={set} />
        </>
      )}
    </div>
  );
}
