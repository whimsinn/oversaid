import { useEffect, useState } from 'react';

/**
 * Themes are sets of semantic tokens in alias.css (surface, ink, line, accent, and one colour per
 * state). Nothing in the interface names a colour directly, so a theme is a change of values only.
 * `surface` repeats the page colour for the browser bar. public/assets/theme-*.js applies the same before the first paint.
 */
export const THEMES = [
  { id: 'void', name: 'Void', surface: '#070708' },
  { id: 'paper', name: 'Paper', surface: '#f5f3ee' },
  { id: 'chrome', name: 'Chrome', surface: '#cfd3d8' },
  { id: 'dusk', name: 'Dusk', surface: '#100d1f' },
] as const;

export type ThemeId = (typeof THEMES)[number]['id'];

const KEY = 'alias.theme';

function stored(): ThemeId {
  try {
    const v = window.localStorage.getItem(KEY);
    if (THEMES.some((t) => t.id === v)) return v as ThemeId;
  } catch {
    /* storage unavailable: fall back to the default */
  }
  return 'void';
}

export function useTheme(): [ThemeId, (t: ThemeId) => void] {
  const [theme, setTheme] = useState<ThemeId>(() => (typeof window === 'undefined' ? 'void' : stored()));
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEMES.find((t) => t.id === theme)!.surface);
    try {
      window.localStorage.setItem(KEY, theme);
    } catch {
      /* the choice simply does not persist */
    }
  }, [theme]);
  return [theme, setTheme];
}

export function ThemeSwitch({
  theme,
  onTheme,
}: {
  theme: ThemeId;
  onTheme: (t: ThemeId) => void;
}) {
  return (
    <div className="themes" role="group" aria-label="Colour theme">
      {THEMES.map((t) => (
        <button
          key={t.id}
          type="button"
          className="theme-dot"
          data-theme-id={t.id}
          aria-pressed={theme === t.id}
          aria-label={`Theme: ${t.name}`}
          title={t.name}
          onClick={() => onTheme(t.id)}
        >
          <span className="theme-swatch" data-theme-id={t.id} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
