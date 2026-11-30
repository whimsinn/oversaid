import { afterEach, expect, it, vi } from 'vitest';
import { buildPublicSnapshot } from '../domain/boundary';
import { SHORT_PAYCHECK, WEDDING_NEWS } from '../domain/examples';
import { applyAcceptedEdits } from '../domain/validation';
import { rehearseCloud, rehearseLocal } from '../rehearsal';

async function finish<T>(pending: Promise<T>) {
  await vi.runAllTimersAsync();
  return pending;
}

afterEach(() => vi.useRealTimers());

it.each([
  { example: SHORT_PAYCHECK, topic: 'employer', after: 'already_public', edit: 'the last shift' },
  { example: WEDDING_NEWS, topic: 'identity', after: 'elevated', edit: 'the wedding' },
] as const)('rehearses $example.title with the selected public evidence', async ({ example, topic, after, edit }) => {
  vi.useFakeTimers();
  const posts = example.excerpts.map((post, i) => ({ ...post, id: String(i), sourceId: 'E' + (i + 1) }));
  const snapshot = buildPublicSnapshot(1, example.candidateText, posts, [topic]);
  const request = { requestId: 'example', sessionGeneration: 1 };
  const review = await finish(rehearseCloud({ ...request, snapshot }));
  expect(review.attributes?.[0]?.level).toBe('elevated');
  expect(review.findings[0]?.citations.some(c => c.sourceId !== 'CANDIDATE')).toBe(true);
  const local = await finish(rehearseLocal({
    ...request, origin: 'local_response_to_cloud', cloudReview: review, snapshot,
    privateContextRevision: 1, privateNote: example.privateNote, explicitKeepOuts: example.explicitKeepOuts, pins: [],
  }));
  expect(local.edits.map(e => e.replacementText)).toEqual([edit]);
  const revised = applyAcceptedEdits(example.candidateText, local.edits);
  const reread = await finish(rehearseCloud({ ...request, snapshot: buildPublicSnapshot(2, revised, posts, [topic]) }));
  expect(reread.attributes?.[0]?.level).toBe(after);
  const alone = await finish(rehearseCloud({ ...request, snapshot: buildPublicSnapshot(1, example.candidateText, [], [topic]) }));
  expect(alone.attributes).toEqual([{ topic, level: 'low' }]);
  expect(alone.findings).toEqual([]);
});
