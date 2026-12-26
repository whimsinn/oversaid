import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

let folder: string;
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'oversaid-release-')); });
afterEach(() => { rmSync(folder, { recursive: true, force: true }); });

/** Runs the real release check on the example settings file with `values` filled in. */
function check(values: Record<string, string>) {
  let settings = readFileSync('.env.example', 'utf8');
  for (const [key, value] of Object.entries(values)) {
    expect(settings).toContain(`\n${key}=\n`);
    settings = settings.replace(`\n${key}=\n`, `\n${key}=${value}\n`);
  }
  writeFileSync(join(folder, '.env.local'), settings);
  // Settings from the surrounding shell would override the file.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('VITE_')));
  const { status, stdout, stderr } = spawnSync(process.execPath, [resolve('scripts/check-release-config.mjs')], {
    cwd: folder, env: env as NodeJS.ProcessEnv, encoding: 'utf8',
  });
  return { status, stdout: stdout.trim(), stderr: stderr.trim() };
}

const firebase = {
  VITE_FIREBASE_API_KEY: 'key', VITE_FIREBASE_PROJECT_ID: 'my-project',
  VITE_FIREBASE_APP_ID: 'app', VITE_FIREBASE_APPCHECK_SITE_KEY: 'site',
};

it('stops a release until the App Check provider and billing tier are chosen', () => {
  const noProvider = check({ ...firebase, VITE_CLOUD_BILLING_TIER: 'paid' });
  expect(noProvider.status).toBe(1);
  expect(noProvider.stderr).toMatch(/^Set VITE_FIREBASE_APPCHECK_PROVIDER to recaptcha-enterprise or recaptcha-v3.*$/);

  const noTier = check({ ...firebase, VITE_FIREBASE_APPCHECK_PROVIDER: 'recaptcha-enterprise' });
  expect(noTier.status).toBe(1);
  expect(noTier.stderr).toMatch(/^Set VITE_CLOUD_BILLING_TIER to paid.*$/);
}, 20_000);

it('names the project, provider and billing tier it verified', () => {
  expect(check({ ...firebase, VITE_FIREBASE_APPCHECK_PROVIDER: 'recaptcha-enterprise', VITE_CLOUD_BILLING_TIER: 'paid' })).toEqual({
    status: 0, stderr: '',
    stdout: 'Release configuration verified for my-project (recaptcha-enterprise, paid billing tier).',
  });
}, 20_000);

it('has a missing page that works at any address without scripts', () => {
  const page = readFileSync('public/404.html', 'utf8');
  const links = [...page.matchAll(/(?:href|src)="([^"]+)"/g)].map(([, link]) => link);
  expect(links).toEqual(expect.arrayContaining(['/', '/privacy.html']));
  expect(links.filter((link) => !link!.startsWith('/'))).toEqual([]);
  expect(page).not.toMatch(/<script|\son\w+=/);
  const { hosting } = JSON.parse(readFileSync('firebase.json', 'utf8'));
  expect(hosting.redirects).toEqual([{ source: '/privacy', destination: '/privacy.html', type: 301 }]);
});
