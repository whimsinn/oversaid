import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { PROVIDERS } from '../ai/cloudProviders';
import { NewVersionNotice } from '../ui/NewVersionNotice';
import { THEMES, useTheme } from '../ui/theme';

const file = (name: string) => readFileSync(name, 'utf8');
const bar = () => document.querySelector('meta[name="theme-color"]')?.getAttribute('content');

afterEach(() => {
  window.localStorage.clear();
  document.head.innerHTML = '';
  delete document.documentElement.dataset.theme;
});

it('keeps built files cached for good and always asks for the current pages', () => {
  const { hosting } = JSON.parse(file('firebase.json'));
  const cache = Object.fromEntries(hosting.headers.flatMap((rule: { source: string; headers: { key: string; value: string }[] }) =>
    rule.headers.filter(h => h.key === 'Cache-Control').map(h => [rule.source, h.value])));
  expect(cache).toEqual({
    '/assets/**': 'public, max-age=31536000, immutable',
    '/': 'no-cache', '/index.html': 'no-cache', '/privacy.html': 'no-cache',
  });
  // A missing chunk has to fail as missing. A page served in its place would be cached as script for a year.
  expect(hosting.rewrites).toBeUndefined();
  expect(hosting.headers[0].source).toBe('**');
  expect(hosting.headers[0].headers.map((h: { key: string }) => h.key)).toEqual([
    'Referrer-Policy', 'X-Content-Type-Options', 'X-Frame-Options', 'Content-Security-Policy', 'Permissions-Policy']);
});

it('tells the writer to copy the draft when part of an older version is gone', () => {
  render(<NewVersionNotice />);
  expect(screen.queryByRole('alert')).toBeNull();
  const failed = new Event('vite:preloadError', { cancelable: true });
  act(() => { window.dispatchEvent(failed); });
  expect(screen.getByRole('alert')).toHaveTextContent('A new version of Oversaid is out');
  expect(screen.getByRole('alert')).toHaveTextContent(/Copy your draft.*before you reload/);
  // The feature that asked for the file still has to report its own failure.
  expect(failed.defaultPrevented).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
  expect(screen.queryByRole('alert')).toBeNull();
});

it('applies the stored theme and its browser bar colour before the styles load', () => {
  const head = file('index.html').split('</head>')[0]!;
  const script = head.match(/<script src="(\/assets\/theme-.+\.js)"><\/script>/)![1]!;
  const code = file('public' + script);
  // Browsers keep this file for a year, so its name has to change whenever its contents do.
  expect(script).toBe(`/assets/theme-${createHash('sha256').update(code).digest('hex').slice(0, 8)}.js`);
  expect(head.indexOf(script)).toBeGreaterThan(head.indexOf('name="theme-color"'));
  expect(head.indexOf('<style>')).toBeGreaterThan(head.indexOf(script));
  const css = file('src/alias.css');
  const start = (stored: string | null) => {
    document.head.innerHTML = '<meta name="theme-color" content="#000000">';
    if (stored === null) window.localStorage.removeItem('alias.theme');
    else window.localStorage.setItem('alias.theme', stored);
    new Function(code)();
    return [document.documentElement.dataset.theme, bar()];
  };
  for (const { id, surface } of THEMES) {
    expect(start(id)).toEqual([id, surface]);
    expect(css.split(`:root[data-theme='${id}'] {`)[1]).toMatch(new RegExp(`^[^}]*--surface: ${surface};`));
  }
  expect(start(null)).toEqual(['void', THEMES[0].surface]);
  expect(start('toString')).toEqual(['void', THEMES[0].surface]);
});

it('changes the browser bar colour with the theme', () => {
  document.head.innerHTML = '<meta name="theme-color" content="#000000">';
  function Picker() {
    const [theme, setTheme] = useTheme();
    return <button onClick={() => setTheme('paper')}>{theme}</button>;
  }
  render(<Picker />);
  expect(bar()).toBe('#070708');
  fireEvent.click(screen.getByRole('button'));
  expect(bar()).toBe('#f5f3ee');
});

it('names the companies a WebGPU model is downloaded from', () => {
  const policy = file('public/privacy.html').split('Service providers and contact')[1]!;
  expect(policy).toMatch(/WebGPU model.*Hugging Face and GitHub.*IP address/);
  expect(policy).toContain('href="https://huggingface.co/privacy"');
  expect(policy).toContain('href="https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement"');
  expect(file('README.md')).toMatch(/WebGPU model.*Hugging Face and GitHub/);
});

it('hashes every file the editor runs on in the reliability reports', () => {
  const hashed = file('scripts/nano-reliability.mjs').match(/for \(const path of \[(.*'package-lock\.json')\]/)![1]!;
  const missing = new Set<string>(), seen = new Set<string>();
  const visit = (path: string) => {
    if (seen.has(path)) return;
    seen.add(path);
    if (!hashed.includes(`'${path}'`)) missing.add(path);
    for (const [, from] of file(path).matchAll(/from '(\.[^']+)'/g)) {
      const next = posix.join(posix.dirname(path), from + '.ts');
      if (existsSync(next)) visit(next);
    }
  };
  ['src/ai/hybridService.ts', 'src/ai/localEdit.ts', 'src/ai/cloudReview.ts'].forEach(visit);
  expect([...missing]).toEqual([]);
});

it('lets the page reach every provider it offers', () => {
  const allowed = file('firebase.json').match(/connect-src ([^;]+);/)![1]!.split(' ');
  for (const { base } of PROVIDERS) {
    const { origin, hostname } = new URL(base);
    expect(allowed.some((a) => a === origin || (a.startsWith('https://*.') && hostname.endsWith(a.slice(9)))), base).toBe(true);
  }
});

it('starts the page without Firebase, the editor or the reader', () => {
  const seen = new Set<string>(), packages = new Set<string>();
  const visit = (path: string) => {
    if (seen.has(path)) return;
    seen.add(path);
    for (const [, from] of file(path).matchAll(/^(?:import|export)(?! type)[^;]*?from '([^']+)'/gm)) {
      if (!from!.startsWith('.')) { packages.add(from!); continue; }
      const base = posix.join(posix.dirname(path), from!);
      const next = [base + '.ts', base + '.tsx'].find((p) => existsSync(p));
      if (next) visit(next);
    }
  };
  visit('src/main.tsx');
  expect(seen).toContain('src/App.tsx');
  expect(seen).not.toContain('src/ai/localEdit.ts');
  expect(seen).not.toContain('src/ai/cloudReview.ts');
  expect([...packages].filter((name) => /firebase|web-llm/.test(name))).toEqual([]);
});

it('plays the scripted example at reading pace in the app', () => {
  expect(file('src/rehearsalPace.ts')).toContain('{ scale: 1 }');
});
