import { useEffect, useState } from 'react';
import { Menu } from './Menu';

/**
 * Themes are sets of semantic tokens in alias.css (surface, ink, line, accent, and one colour per
 * state). Nothing in the interface names a colour directly, so a theme is a change of values only.
 */
export const THEMES = [
  { id: 'void', name: 'Void' },
  { id: 'paper', name: 'Paper' },
  { id: 'chrome', name: 'Chrome' },
  { id: 'dusk', name: 'Dusk' },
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
    try {
      window.localStorage.setItem(KEY, theme);
    } catch {
      /* the choice simply does not persist */
    }
  }, [theme]);
  return [theme, setTheme];
}

/**
 * Landing keeps the four tactile split-swatches exposed.
 * Off the landing page (workspace, preview, evaluation), themes condense into an instrument dropdown
 * showing the active palette directly (swatch + name) and using Oversaid's diamond mark inside.
 */
export function ThemeSwitch({
  theme,
  onTheme,
  variant = 'dots',
}: {
  theme: ThemeId;
  onTheme: (t: ThemeId) => void;
  variant?: 'dots' | 'menu';
}) {
  if (variant === 'menu') {
    const active = THEMES.find((t) => t.id === theme) ?? THEMES[0];
    return (
      <Menu
        className="theme-menu"
        ariaLabel={`Colour theme: ${active.name}`}
        label={
          <>
            <span className="theme-swatch theme-swatch-sm" data-theme-id={active.id} aria-hidden="true" />
            <span>{active.name}</span>
          </>
        }
      >
        {(close) => (
          <ul className="menu menu-compact" role="menu" aria-label="Colour theme">
            {THEMES.map((t) => {
              const isCurrent = theme === t.id;
              return (
                <li key={t.id} role="none">
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={isCurrent}
                    aria-label={`Theme: ${t.name}`}
                    className={`theme-opt ${isCurrent ? 'is-active' : ''}`}
                    onClick={() => {
                      onTheme(t.id);
                      close();
                    }}
                  >
                    <span className="theme-swatch" data-theme-id={t.id} aria-hidden="true" />
                    <span className="theme-opt-name">{t.name}</span>
                    <span className="theme-opt-mark" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Menu>
    );
  }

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
