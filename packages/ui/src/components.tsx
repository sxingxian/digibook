import { useState, type ReactNode } from 'react';
import { applyTheme, readTheme, THEMES, type Theme } from './theme';

const LABELS: Record<Theme, string> = { system: 'Auto', light: 'Light', dark: 'Dark' };

/** The ribbon bookmark mark plus the word. */
export function Logo({ size = 22 }: { size?: number }) {
  return (
    <span className="logo">
      <svg viewBox="0 0 512 512" aria-hidden="true" style={{ width: size, height: size }}>
        <rect width="512" height="512" rx="112" fill="#0A0B10" />
        <g transform="translate(256 256) scale(1.18) translate(-260 -256)">
          <rect x="120" y="150" width="72" height="236" rx="10" fill="#FAFAF7" />
          <rect x="206" y="112" width="72" height="274" rx="10" fill="#C9D2FF" />
          <rect x="329" y="140" width="72" height="246" rx="10" fill="#FF5533" transform="rotate(-12 329 386)" />
          <rect x="104" y="392" width="312" height="14" rx="7" fill="#4A4F63" />
        </g>
      </svg>
      digibook
    </span>
  );
}

/** Auto / Light / Dark switch. onChange lets the caller also save the choice on the account. */
export function ThemeSwitch({ label = 'Theme', onChange }: { label?: string; onChange?: (t: Theme) => void }) {
  const [theme, setTheme] = useState<Theme>(readTheme);
  return (
    <div className="seg" role="group" aria-label={label}>
      {THEMES.map((t) => (
        <button
          key={t}
          type="button"
          aria-pressed={theme === t}
          onClick={() => {
            applyTheme(t);
            setTheme(t);
            onChange?.(t);
          }}
        >
          {LABELS[t]}
        </button>
      ))}
    </div>
  );
}

/** The one sign, on every site, that something is on its way. Always next to words that say what. */
export const Spin = () => <span className="spin" aria-hidden="true" />;

/** What a button says: its own words, or while it works a spinner and what it is doing. */
export const Working = ({ on, label, children }: { on: boolean; label: string; children: ReactNode }) =>
  on ? (
    <>
      <Spin />
      {label}
    </>
  ) : (
    <>{children}</>
  );
