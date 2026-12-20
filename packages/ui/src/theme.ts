export type Theme = 'system' | 'light' | 'dark';

export const THEME_KEY = 'db-theme';
export const THEMES: readonly Theme[] = ['system', 'light', 'dark'];

export function isTheme(v: unknown): v is Theme {
  return v === 'system' || v === 'light' || v === 'dark';
}

export function readTheme(): Theme {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return isTheme(v) ? v : 'system';
  } catch {
    return 'system';
  }
}

/** Applies a theme to the page and remembers it in this browser. 'system' follows the device. */
export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  if (theme === 'system') delete root.dataset.theme;
  else root.dataset.theme = theme;
  syncThemeColor(theme);
  try {
    if (theme === 'system') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Private mode: the choice lasts for this page only.
  }
}

const BAR = { light: '#FAFAF7', dark: '#0A0B10' } as const;

/** Keeps the phone's status bar and the installed app's title bar the same colour as the page. */
function syncThemeColor(theme: Theme): void {
  for (const m of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const own = m.media.includes('light') ? 'light' : m.media.includes('dark') ? 'dark' : null;
    m.content = BAR[theme === 'system' ? (own ?? 'dark') : theme];
  }
}
