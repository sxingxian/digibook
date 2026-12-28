import type { Theme } from '@digibook/ui';
import { ThemeIcon } from '../icons';
import { isDark } from '../lib/room';

/** The vermilion ribbon. It only ever marks a place in a book. */
export const Ribbon = () => <span className="ribbon" aria-hidden="true" />;

export function ThemeButton({ onTheme, className = '' }: { onTheme: (t: Theme) => void; className?: string }) {
  return (
    <button type="button" className={`icon ${className}`} aria-label="Switch between light and dark" onClick={() => onTheme(isDark() ? 'light' : 'dark')}>
      <ThemeIcon />
    </button>
  );
}

export const Progress = ({ value, label }: { value: number; label: string }) => (
  <span className="pbar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)}>
    <i style={{ width: `${Math.max(3, value * 100)}%` }} />
  </span>
);
