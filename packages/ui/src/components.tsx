import { useState } from 'react';
import { applyTheme, readTheme, THEMES, type Theme } from './theme';

const LABELS: Record<Theme, string> = { system: 'Auto', light: 'Light', dark: 'Dark' };

/** The ribbon bookmark mark plus the word. */
export function Logo({ size = 14 }: { size?: number }) {
  return (
    <span className="logo">
      <svg viewBox="0 0 18 24" aria-hidden="true" style={{ width: size, height: (size * 24) / 18 }}>
        <path d="M2 0h14v24l-7-5-7 5z" fill="#FF5533" />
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
