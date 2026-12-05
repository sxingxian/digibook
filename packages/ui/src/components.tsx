import { useState } from 'react';
import { applyTheme, readTheme, THEMES, type Theme } from './theme';

const LABELS: Record<Theme, string> = { system: 'Auto', light: 'Light', dark: 'Dark' };

/** The ribbon bookmark mark plus the word. */
export function Logo({ size = 22 }: { size?: number }) {
  return (
    <span className="logo">
      <svg viewBox="0 0 512 512" aria-hidden="true" style={{ width: size, height: size }}>
        <rect width="512" height="512" rx="112" fill="#0A0B10"/><g transform="translate(256 256) scale(1.18) translate(-256 -256)"><rect x="120" y="150" width="72" height="236" rx="10" fill="#FAFAF7"/>
<rect x="206" y="112" width="72" height="274" rx="10" fill="#C9D2FF"/>
<g transform="rotate(14 330 386)"><rect x="294" y="140" width="72" height="246" rx="10" fill="#FF5533"/></g>
<rect x="104" y="392" width="304" height="14" rx="7" fill="#C9CAD1"/></g>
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
