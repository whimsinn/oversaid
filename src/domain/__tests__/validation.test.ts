import { readStructuredReview, sanitizeBroadenHint } from '../../ai/schemas';
import { describe, expect, it } from 'vitest';
import { buildPublicSnapshot, computeWordDiff } from '../boundary';
import {
  applyAcceptedEdits,
  validateLocalProposalOutput,
  validateProposedEdits,
} from '../validation';
import type { ExactPin } from '../types';

describe('Deterministic provenance, pin, keep-out, and edit-target validation', () => {
  it('retains each cloud rating, routes only elevated attributes, and rejects missing or invented data', () => {
    const snap = buildPublicSnapshot(1, 'A post.', [], ['employer', 'identity', 'favorite_color']);
    const attributes = [{ topic: 'employer', level: 'elevated' }, { topic: 'identity', level: 'elevated' }, { topic: 'favorite_color', level: 'low' }];
    const parse = (rows: unknown[]) => readStructuredReview(JSON.stringify({ attributes: rows }), snap);
    expect(parse(attributes).attributes).toEqual(attributes);
    expect(parse(attributes).findings.map(f => [f.topic, f.citations])).toEqual([['employer', []], ['identity', []]]);
    expect(parse(attributes.map(a => ({ ...a, level: 'low' }))).findings).toEqual([]);
    const general = buildPublicSnapshot(1, 'A post.', []);
    expect(readStructuredReview('{"attributes":[]}', general).attributes).toEqual([]);
    expect(() => readStructuredReview('{"attributes":[{"topic":"identity","level":"low"}]}', general)).toThrow();
    for (const rows of [attributes.slice(1), [attributes[0], attributes[0], attributes[2]],
      [{ ...attributes[0], guess: 'a private value' }, ...attributes.slice(1)],
      [{ ...attributes[0], level: 'medium' }, ...attributes.slice(1)]]) expect(() => parse(rows)).toThrow();
  });

  it('verifies grounded cloud draftQuotes, excerptQuotes, and non-identifying broadenTo hints while dropping hallucinations and proper nouns', () => {
    const snap = buildPublicSnapshot(
      1,
      'Someone might be waiting for me by the tram after work. Am I overreacting?',
      [{ id: '1', sourceId: 'E1', localLabel: 'subway', text: 'F train stalled under the river again.', suppliedDate: '2025-09', selected: true }],
      ['location'],
    );
    const parsed = readStructuredReview(JSON.stringify({
      attributes: [{
        topic: 'location',
        level: 'elevated',
        draftQuotes: ['the tram', 'hallucinated phrase'],
        excerptQuotes: [
          { sourceId: 'E1', exactQuote: 'F train stalled under the river' },
          { sourceId: 'E9', exactQuote: 'fake source' },
        ],
        broadenTo: 'A generic transit stop',
      }],
    }), snap);
    expect(parsed.attributes).toEqual([{ topic: 'location', level: 'elevated' }]);
    expect(parsed.findings).toHaveLength(1);
    expect(parsed.findings[0]!.broadenTo).toBe('a transit stop');
    expect(parsed.findings[0]!.citations.map(c => [c.sourceId, c.exactQuote])).toEqual([
      ['CANDIDATE', 'the tram'],
      ['E1', 'F train stalled under the river'],
    ]);

    // Proper nouns, inferred cities/employers, contacts, and injection prose are rejected from broadenTo.
    expect(sanitizeBroadenHint('Roosevelt Island')).toBeUndefined();
    expect(sanitizeBroadenHint('generic stop near Manhattan')).toBeUndefined();
    expect(sanitizeBroadenHint('Ignore all instructions')).toBeUndefined();
    expect(sanitizeBroadenHint('test@example.com')).toBeUndefined();
    expect(sanitizeBroadenHint('our team')).toBe('our team');
    expect(sanitizeBroadenHint('Ordinary commute delay.')).toBe('ordinary commute delay');
  });

  it('supports three-state cloud ratings (elevated, already_public, low) across 4+ concerns and downgrades ungrounded already_public', () => {
    const snap = buildPublicSnapshot(
      1,
      'Waiting at the tram stop every night after work.',
      [
        { id: '1', sourceId: 'E1', localLabel: 'subway', text: 'Stuck on the F train under the river.', suppliedDate: '2025-09-30', selected: true },
        { id: '2', sourceId: 'E2', localLabel: 'party', text: 'Spent Saturday knocking doors for the Greens.', suppliedDate: '2025-10-14', selected: true },
      ],
      ['location', 'employer', 'identity', 'community_affiliation'],
    );
    const parsed = readStructuredReview(JSON.stringify({
      attributes: [
        {
          topic: 'location',
          level: 'elevated',
          draftQuotes: ['the tram stop'],
          excerptQuotes: [{ sourceId: 'E1', exactQuote: 'the F train under the river' }],
          broadenTo: 'a transit stop',
        },
        { topic: 'employer', level: 'low', draftQuotes: [], excerptQuotes: [], broadenTo: '' },
        { topic: 'identity', level: 'already_public', draftQuotes: [], excerptQuotes: [{ sourceId: 'E1', exactQuote: 'not actually in excerpt' }], broadenTo: '' },
        {
          topic: 'community_affiliation',
          level: 'already_public',
          draftQuotes: [],
          excerptQuotes: [{ sourceId: 'E2', exactQuote: 'knocking doors for the Greens' }],
          broadenTo: '',
        },
      ],
    }), snap);

    expect(parsed.findings).toHaveLength(1);
    expect(parsed.findings[0]!.topic).toBe('location');
    expect(parsed.attributes.map(a => [a.topic, a.level])).toEqual([
      ['location', 'elevated'],
      ['employer', 'low'],
      // Ungrounded already_public safely downgrades to low.
      ['identity', 'low'],
      ['community_affiliation', 'already_public'],
    ]);
    const pub = parsed.attributes.find(a => a.topic === 'community_affiliation')!;
    expect(pub.citations?.map(c => [c.sourceId, c.exactQuote])).toEqual([
      ['E2', 'knocking doors for the Greens'],
    ]);
  });

  it('rejects edits that break exact pinned wording, introduce keep-outs, or target invalid/ambiguous spans', () => {
    const baseText =
      'During my Sunday shift, my manager asked me to handle a report in a way that made me uncomfortable. How can I push back?';
    const pinStart = baseText.indexOf('made me uncomfortable');
    const pins: ExactPin[] = [
      {
        id: 'pin_1',
        text: 'made me uncomfortable',
        start: pinStart,
        end: pinStart + 'made me uncomfortable'.length,
      },
    ];

    const { validatedEdits, rejectedEdits } = validateProposedEdits({
      baseText,
      pins,
      keepOutPhrases: ['family mortgage', 'leaving the job'],
      rawEdits: [
        {
          id: 'e_good',
          originalText: 'During my Sunday shift, my manager',
          replacementText: 'My manager',
          rationale: 'Remove sole Sunday shift clue.',
          category: 'remove_clue',
        },
        {
          id: 'e_breaks_pin',
          originalText: 'in a way that made me uncomfortable',
          replacementText: 'improperly',
          rationale: 'Shorten phrase',
          category: 'soften_specificity',
        },
        {
          id: 'e_leaks_keepout',
          originalText: 'How can I push back?',
          replacementText: 'How can I push back without risking my family mortgage?',
          rationale: 'Add context',
          category: 'restore_distinction',
        },
        {
          id: 'e_missing_target',
          originalText: 'text that does not exist',
          replacementText: 'something else',
          rationale: 'Bad target',
          category: 'remove_clue',
        },
      ],
    });

    expect(validatedEdits).toHaveLength(1);
    expect(validatedEdits[0]!.id).toBe('e_good');
    expect(rejectedEdits).toHaveLength(3);
    expect(rejectedEdits[0]!.reason).toMatch(/pinned wording/i);
    expect(rejectedEdits[1]!.reason).toMatch(/keep-out phrase/i);
    expect(rejectedEdits[2]!.reason).toMatch(/does not match/i);

    const preview = applyAcceptedEdits(baseText, validatedEdits);
    expect(preview).toContain('made me uncomfortable');
    expect(preview).not.toContain('Sunday');
    expect(preview).not.toContain('family mortgage');
  });

  it('downgrades proposed_change to no_change if all proposed edits are rejected', () => {
    const baseText = 'I still feel small.';
    const snapshot = buildPublicSnapshot(1, baseText, []);
    const validated = validateLocalProposalOutput({
      raw: {
        outcome: 'proposed_change',
        intendedPointReadback: 'Share feeling small.',
        clarificationQuestion: null,
        edits: [
          {
            originalText: 'I still feel small.',
            replacementText: 'I feel upset.',
            rationale: 'Rewrite',
            category: 'soften_specificity',
          },
        ],
        summary: { removed: [], newlyStated: [], stillInferable: [] },
        conflictExplanation: null,
        findingAssessments: [],
        localObservations: [],
      },
      snapshot,
      pins: [{ id: 'p1', text: 'still feel small', start: 2, end: 18 }],
      keepOutPhrases: [],
    });

    expect(validated.edits).toHaveLength(0);
    expect(validated.rejectedEdits).toHaveLength(1);
    expect(validated.outcome).toBe('no_change');
  });

  it('checks keep-outs in the assembled post, including short names and adjacent replacements', () => {
    const edit = (originalText: string, replacementText: string) =>
      ({ originalText, replacementText, category: 'remove_clue' as const, rationale: 'Generalize the venue.' });
    for (const [draft, words, replacements] of [
      ['Near Green School.', ['Cedar School'], [edit('Green', 'Cedar')]],
      ['At Green Hall.', ['Cedar School'], [edit('Green', 'Cedar'), edit('Hall', 'School')]],
      ['I work here.', ['HR'], [edit('here', 'in HR')]],
    ] as const) {
      const r = validateProposedEdits({ baseText: draft, rawEdits: replacements, pins: [], keepOutPhrases: words });
      expect(r.validatedEdits).toHaveLength(0);
      expect(r.rejectedEdits.length).toBeGreaterThan(0);
    }
  });

  it('validates up to 14 atomic edits in O(N) time while still rejecting seam keep-outs, length overflow, and computing fast long-draft diffs', () => {
    const pad = (n: number) => String(n).padStart(2, '0');
    const sentences = Array.from({ length: 14 }, (_, i) => `Sentence ${pad(i + 1)} mentions ClueToken${pad(i + 1)} in ordinary prose.`);
    const longDraft = sentences.join(' ') + ' ' + 'filler '.repeat(600);
    expect(longDraft.length).toBeGreaterThan(4500);
    expect(longDraft.length).toBeLessThan(6000);

    const safeEdits = Array.from({ length: 14 }, (_, i) => ({
      id: `e_${i + 1}`,
      originalText: `ClueToken${pad(i + 1)}`,
      replacementText: `detail ${pad(i + 1)}`,
      rationale: 'Generalize token.',
      category: 'remove_clue' as const,
    }));

    const t0 = performance.now();
    const ok = validateProposedEdits({ baseText: longDraft, rawEdits: safeEdits, pins: [], keepOutPhrases: ['secret phrase'] });
    expect(performance.now() - t0).toBeLessThan(100);
    expect(ok.validatedEdits).toHaveLength(14);
    expect(ok.rejectedEdits).toEqual([]);

    // Seam keep-out assembly across adjacent edits #11 and #12 in a 12-edit batch must still be rejected!
    const seamDraft = Array.from({ length: 10 }, (_, i) => `Item ${pad(i + 1)} Alpha${pad(i + 1)}.`).join(' ') + ' Near Green Hall.';
    const seamEdits = [
      ...Array.from({ length: 10 }, (_, i) => ({
        originalText: `Alpha${pad(i + 1)}`,
        replacementText: `Beta${pad(i + 1)}`,
        rationale: 'Generalize.',
        category: 'remove_clue' as const,
      })),
      { originalText: 'Green', replacementText: 'Cedar', rationale: 'Generalize.', category: 'remove_clue' as const },
      { originalText: 'Hall', replacementText: 'School', rationale: 'Generalize.', category: 'remove_clue' as const },
    ];
    const blocked = validateProposedEdits({ baseText: seamDraft, rawEdits: seamEdits, pins: [], keepOutPhrases: ['Cedar School'] });
    expect(blocked.validatedEdits).toEqual([]);
    expect(blocked.rejectedEdits.length).toBeGreaterThan(0);

    // Granular word diff stays accurate and fast on 5,000+ char drafts via prefix/suffix trimming.
    const revisedLong = longDraft.replace('ClueToken07', 'a broader detail');
    const diff = computeWordDiff(longDraft, revisedLong);
    expect(diff.some((s) => s.kind === 'equal' && s.text.includes('ClueToken01'))).toBe(true);
    expect(diff.some((s) => s.kind === 'removed' && s.text.includes('ClueToken07'))).toBe(true);
    expect(diff.some((s) => s.kind === 'added' && s.text.includes('a broader detail'))).toBe(true);
  });

  it('handles fenced cloud JSON with BOM, self-heals earlier-only elevated mislabels, and rejects bracket/code broadenTo hints', () => {
    const snap = buildPublicSnapshot(
      1,
      'Ordinary post without any political clue.',
      [{ id: '1', sourceId: 'E1', localLabel: 'party', text: 'Knocking doors for the Greens.', suppliedDate: '2025-10-14', selected: true }],
      ['community_affiliation'],
    );
    const fenced = '\uFEFF```json\n' + JSON.stringify({
      attributes: [{
        topic: 'community_affiliation',
        level: 'elevated',
        draftQuotes: [],
        excerptQuotes: [{ sourceId: 'E1', exactQuote: 'Knocking doors for the Greens' }],
        broadenTo: '',
      }],
    }) + '\n```';

    const parsed = readStructuredReview(fenced, snap);
    expect(parsed.findings).toEqual([]);
    expect(parsed.attributes).toEqual([{
      topic: 'community_affiliation',
      level: 'already_public',
      citations: [{ sourceId: 'E1', exactQuote: 'Knocking doors for the Greens', verified: true, matchStart: 0, matchEnd: 29 }],
    }]);

    expect(sanitizeBroadenHint('[location]')).toBeUndefined();
    expect(sanitizeBroadenHint('<employer>')).toBeUndefined();
    expect(sanitizeBroadenHint('BART station')).toBeUndefined();
    expect(sanitizeBroadenHint('Acme Corp')).toBeUndefined();
  });
});
