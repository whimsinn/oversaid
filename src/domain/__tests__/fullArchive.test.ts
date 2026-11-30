import { describe, expect, it } from 'vitest';
import { readerSchema, SOURCE_ID_ENUM_LIMIT } from '../../ai/schemas';
import {
  assertCloudPayloadBoundary,
  buildCloudReviewPayload,
  buildPublicSnapshot,
  buildReaderPacket,
  estimateSendChars,
  fitSendBudget,
} from '../boundary';
import { planArchiveSend } from '../relevance';
import { LIMITS, type Excerpt } from '../types';

const DRAFT =
  "I think a guy from my building has been timing my commute home. Three nights this week he's been waiting at the tram stop when I get off.";
const TOPICS = ['location', 'employer', 'identity', 'community_affiliation'] as const;

function post(n: number, text: string, selected = true): Excerpt {
  return {
    id: `p${n}`,
    sourceId: `E${n}`,
    localLabel: `Post ${n}`,
    text,
    suppliedDate: `2025-${String((n % 12) + 1).padStart(2, '0')}-10`,
    selected,
  };
}

/** Pulls the sourceId schema node out of the reader's response schema. */
function sourceIdSchema(schema: ReturnType<typeof readerSchema>) {
  const item = schema.properties.attributes.items.properties.excerptQuotes.items as {
    properties: { sourceId: { type: string; enum?: string[] } };
  };
  return item.properties.sourceId;
}

describe('Full-archive reviews (exclude rather than include)', () => {
  it('sends every included post of an 800-post archive, sharpest clues first, and never a left-out post', () => {
    const filler = Array.from({ length: 800 }, (_, i) =>
      post(i + 1, `Random everyday thought number ${i + 1} about soup, movies, puzzles, or rainy afternoons.`),
    );
    const clues = [
      post(801, 'Stuck on the F train under the river after work for twenty minutes with zero cell service.'),
      post(802, 'Volunteered at the Green Party local table all afternoon and went through three bottles of sunscreen.'),
      post(803, 'Love paying this much rent for the package room to leave my box sitting open by the front desk.'),
    ];
    const leftOut = post(804, 'I left this one out: the tram stop by my building.', false);
    const excerpts = [...filler, ...clues, leftOut];

    const plan = planArchiveSend({ draftText: DRAFT, excerpts, topics: TOPICS });

    expect(plan.eligibleCount).toBe(803);
    expect(plan.included).toHaveLength(803);
    expect(plan.overflow).toHaveLength(0);
    expect(plan.included.some((e) => e.id === leftOut.id)).toBe(false);
    // Ranking only orders the archive: the planted clues lead and carry local reason tags.
    const leadIds = new Set(plan.included.slice(0, LIMITS.DEFAULT_RETRIEVED_EXCERPTS).map((e) => e.id));
    for (const clue of clues) {
      expect(leadIds.has(clue.id)).toBe(true);
      expect(plan.reasonById[clue.id]).toBeTruthy();
    }
    expect(Object.keys(plan.reasonById).length).toBeLessThanOrEqual(LIMITS.DEFAULT_RETRIEVED_EXCERPTS);

    const snapshot = buildPublicSnapshot(1, DRAFT, plan.included, [...TOPICS]);
    expect(snapshot.excerpts).toHaveLength(803);
    expect(snapshot.excerpts[0]!.sourceId).toBe(plan.included[0]!.sourceId);
    const payload = buildCloudReviewPayload(snapshot);
    // The budget estimate bounds the real packet the reader receives.
    const realExcerptChars = JSON.stringify(buildReaderPacket(payload).excerpts).length;
    expect(fitSendBudget(plan.included).chars).toBeGreaterThanOrEqual(realExcerptChars);
    expect(JSON.stringify(payload)).not.toContain('I left this one out');
    expect(JSON.stringify(payload)).not.toContain('Post 1'); // local labels never leave

    // Hundreds of IDs are not enumerated in the response schema; citations are verified locally instead.
    expect(sourceIdSchema(readerSchema(payload))).toEqual({ type: 'string' });
  });

  it('fills one review up to its size budget when the archive is too large, keeping the most relevant posts', () => {
    const long = (n: number) => post(n, `Long reflective entry ${n}. ${'Nothing identifying here at all. '.repeat(74)}`);
    const archive = Array.from({ length: 400 }, (_, i) => long(i + 1));
    const clue = post(401, 'Waiting at the tram stop outside my building again tonight.');
    const excerpts = [...archive, clue];
    const archiveCost = excerpts.reduce((n, e) => n + estimateSendChars(e.text, e.suppliedDate), 0);
    expect(archiveCost).toBeGreaterThan(LIMITS.MAX_SEND_ARCHIVE_CHARS);

    const plan = planArchiveSend({ draftText: DRAFT, excerpts, topics: TOPICS });

    expect(fitSendBudget(plan.included).chars).toBeLessThanOrEqual(LIMITS.MAX_SEND_ARCHIVE_CHARS);
    expect(plan.overflow.length).toBeGreaterThan(0);
    expect(plan.included.length + plan.overflow.length).toBe(401);
    expect(plan.included[0]!.id).toBe(clue.id);

    // The staged subset is exactly what the snapshot sends, and it passes the outbound guard.
    const snapshot = buildPublicSnapshot(1, DRAFT, plan.included, [...TOPICS]);
    expect(snapshot.excerpts.map((e) => e.sourceId)).toEqual(plan.included.map((e) => e.sourceId));
    expect(() => buildCloudReviewPayload(snapshot)).not.toThrow();
  });

  it('never builds or accepts a payload over the per-review character budget', () => {
    const big = Array.from({ length: 300 }, (_, i) => post(i + 1, 'x'.repeat(LIMITS.MAX_EXCERPT_CHARS)));
    const snapshot = buildPublicSnapshot(1, 'Hello', big);
    const realExcerptChars = JSON.stringify(buildReaderPacket(buildCloudReviewPayload(snapshot)).excerpts).length;
    expect(realExcerptChars).toBeLessThanOrEqual(LIMITS.MAX_SEND_ARCHIVE_CHARS);
    expect(snapshot.excerpts.length).toBe(fitSendBudget(big).fitted.length);

    expect(() =>
      assertCloudPayloadBoundary({
        candidateText: 'Hello',
        excerpts: big.map((e) => ({ sourceId: e.sourceId, text: e.text })),
      }),
    ).toThrow(/exceed .* characters/i);
  });

  it('estimates at least the real packet size for awkward text', () => {
    const awkward = [
      'He said "meet at St. Mark\'s Pl. at 5 p.m." and left.\nThen: nothing!! Really?? Ok…',
      'Line one\n\nLine two\twith a tab and a backslash \\ here. Short. Shorter. S.',
      '🚋 Tram again. ¿Qué? Ça va. 東京は雨。Done.',
      'No punctuation at all just a long run of words that never ends',
    ];
    const posts = awkward.map((text, i) => ({ ...post(i + 1, text), suppliedDate: i % 2 ? '' : '2025-09-30' }));
    const payload = buildCloudReviewPayload(buildPublicSnapshot(1, 'Hello', posts));
    for (const [i, entry] of buildReaderPacket(payload).excerpts.entries()) {
      expect(estimateSendChars(posts[i]!.text, posts[i]!.suppliedDate)).toBeGreaterThanOrEqual(JSON.stringify(entry).length + 1);
    }
  });

  it('keeps the enumerated source-ID schema for sends up to the live-verified size', () => {
    const few = Array.from({ length: SOURCE_ID_ENUM_LIMIT }, (_, i) => post(i + 1, `Short post ${i + 1}.`));
    const schema = readerSchema(buildCloudReviewPayload(buildPublicSnapshot(1, 'Hello', few)));
    expect(sourceIdSchema(schema).enum).toHaveLength(SOURCE_ID_ENUM_LIMIT);
  });
});
