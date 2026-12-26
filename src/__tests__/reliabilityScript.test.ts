import { readFileSync } from 'node:fs';
import { beforeEach, expect, it, vi } from 'vitest';
import { readStructuredReview } from '../ai/schemas';
import * as boundary from '../domain/boundary';
import * as validation from '../domain/validation';
import { countFreeRun, freeRunsLeft } from '../storage/cloudSettings';

interface RatingCase { id: string }
interface Suites {
  ratingCases: RatingCase[];
  runCase: (c: RatingCase) => Promise<{ pass: boolean }>;
  runWorkspace: (c: { live: boolean; draft: string }) => Promise<unknown>;
}

// The script starts as soon as it is loaded, so this takes its cases and page functions out of the source.
const script = readFileSync('scripts/nano-reliability.mjs', 'utf8');
const between = (from: string, to: string) => script.slice(script.indexOf(from), script.indexOf(to, script.indexOf(from)));
const runApprovedCloudReview = vi.fn();
const modules: Record<string, unknown> = {
  '/src/ai/hybridService.ts': { runApprovedCloudReview },
  '/src/domain/boundary.ts': boundary,
  '/src/domain/validation.ts': validation,
  '/src/ai/schemas.ts': { readStructuredReview },
};
const { ratingCases, runCase, runWorkspace } = new Function('load', [
  between('const cases = [', 'const debuggerUrl').replaceAll('import(', 'load('),
  between('const quotedContact', 'const inputs'),
  'return { ratingCases, runCase, runWorkspace };',
].join('\n'))(async (path: string) => modules[path]) as Suites;

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = '';
});

/** Rates a case with a scripted reader reply that goes through the real validation. */
async function rate(id: string, level: string, sourceQuote?: string) {
  runApprovedCloudReview.mockImplementationOnce(async ({ snapshot }) => readStructuredReview(JSON.stringify({
    attributes: [{ topic: snapshot.reviewTopics[0], level, draftQuotes: [], broadenTo: '',
      excerptQuotes: sourceQuote ? [{ sourceId: 'E1', exactQuote: sourceQuote }] : [] }],
  }), snapshot));
  return (await runCase(ratingCases.find((c) => c.id === id)!)).pass;
}

it('accepts "already public" in ratings-live only where an earlier post holds the clue', async () => {
  expect(await rate('place-only-in-history', 'already_public', 'opposite the Amber Dial Clocktower')).toBe(true);
  expect(await rate('place-only-in-history', 'low')).toBe(true);
  expect(await rate('unrelated-earlier-writing', 'low')).toBe(true);
  expect(await rate('unrelated-earlier-writing', 'already_public', 'Foxglove Market')).toBe(false);
  expect(await rate('specific-workplace', 'low')).toBe(false);
});

it('starts each website run with all free reviews', async () => {
  countFreeRun(1);
  countFreeRun(1);
  expect(freeRunsLeft()).toBe(0);
  // An error on the page ends the run at its first step.
  document.body.innerHTML = '<div class="ws-notice-strip" role="alert">Stop here</div>';
  await expect(runWorkspace({ live: true, draft: 'A post.' })).rejects.toThrow('Stop here');
  expect(freeRunsLeft()).toBe(2);
});
