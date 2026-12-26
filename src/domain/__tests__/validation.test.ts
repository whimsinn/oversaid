import { extractJsonFromModelText, readStructuredReview, sanitizeBroadenHint } from '../../ai/schemas';
import { describe, expect, it } from 'vitest';
import { buildPublicSnapshot, computeWordDiff } from '../boundary';
import {
  applyAcceptedEdits,
  findPhrase,
  keepOutCount,
  mentionsAny,
  validateLocalProposalOutput,
  reconcilePinsAfterTextChange,
  validateProposedEdits,
} from '../validation';
import { LIMITS, type ExactPin } from '../types';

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
    // A dropped quote leaves its finding in place, so there is no number of rejected findings to report.
    expect(Object.keys(parsed)).toEqual(['attributes', 'findings']);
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
      },
      snapshot,
      pins: [{ id: 'p1', text: 'still feel small', start: 2, end: 18 }],
      keepOutPhrases: [],
    });

    expect(validated.edits).toHaveLength(0);
    expect(validated.rejectedEdits).toHaveLength(1);
    expect(validated.outcome).toBe('no_change');
  });

  it('keeps a pin on the words the writer chose when the same words appear earlier', () => {
    const before = 'My sister called. Later my sister left.';
    const start = before.lastIndexOf('sister');
    const pin: ExactPin = { id: 'p', text: 'sister', start, end: start + 6 };
    const at = (text: string) => reconcilePinsAfterTextChange(before, text, [pin]).map((p) => p.start);

    expect(at('My sister called. Later my sister left for good.')).toEqual([start]);
    expect(at('Oh! ' + before)).toEqual([start + 4]);
    expect(at('My sister called today. Later my sister left.')).toEqual([start + 6]);
    expect(at('My sister called. Later she left.')).toEqual([3]);
    expect(at('Nobody called.')).toEqual([]);
    // Two pins never collapse onto one occurrence.
    const both = [{ id: 'a', text: 'sister', start: 3, end: 9 }, pin];
    expect(reconcilePinsAfterTextChange(before, 'My sister called.', both).map((p) => p.id)).toEqual(['a']);
  });

  it('finds a keep-out however it is styled, hyphenated or written, and only as whole words', () => {
    for (const [text, phrase, found] of [
      ['I work at _Tesla_ and **Tesla**.', 'Tesla', ['Tesla', 'Tesla']],
      ['I work at Tesla™, not Teslas or a Teslaesque place.', 'tesla', ['Tesla']],
      ['An iPhone® Pro', 'iPhone Pro', ['iPhone® Pro']],
      ['At T\u2011Mobile, T\u2013Mobile or T-Mobile', 'T-Mobile', ['T\u2011Mobile', 'T\u2013Mobile', 'T-Mobile']],
      ['Tes\u00adla or Te\u200bsla', 'Tesla', ['Tes\u00adla', 'Te\u200bsla']],
      ['O\u02bcBrien, O’Brien and O\'Brien', "O'Brien", ['O\u02bcBrien', 'O’Brien', "O'Brien"]],
      ['東京に住んでいます。', '東京', ['東京']],
      ['昨日はTeslaで働いた', 'Tesla', ['Tesla']],
      ['ソニーに入社', 'ソニー', ['ソニー']],
      ['Cafe\u0301 Luna, then Café\nLuna', 'café luna', ['Cafe\u0301 Luna', 'Café\nLuna']],
      ['ﬁnance 𝗧𝗲𝘀𝗹𝗮 İzmir Tesla', 'Tesla', ['𝗧𝗲𝘀𝗹𝗮', 'Tesla']],
      ['Teſla, \u212Aate and New\n York', 'tesla', ['Teſla']],
      ['Teſla, \u212Aate and New\n York', ' Kate', ['\u212Aate']],
      ['Teſla, \u212Aate and New\n York', 'new york', ['New\n York']],
      ['Anything', ' ', []],
    ] as const) {
      expect(findPhrase(text, phrase).map(({ start, end }) => text.slice(start, end)), text).toEqual(found);
      expect(keepOutCount(text, phrase), text).toBe(found.length);
      expect(mentionsAny(text, ['absent', phrase]), text).toBe(found.length > 0);
    }
    expect(mentionsAny('Anything', [])).toBe(false);
    expect(mentionsAny('St. Mark or C++?', ['st. mark', 'c++'])).toBe(true);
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

  it('finds a keep-out that only some of 9 to 16 edits build, whichever edits stand between them', () => {
    const edit = (originalText: string, replacementText: string) =>
      ({ originalText, replacementText, category: 'remove_clue' as const, rationale: 'General wording.' });
    const others = Array.from({ length: 10 }, (_, i) => String.fromCharCode(65 + i).repeat(4));
    const check = (words: string, edits: ReturnType<typeof edit>[], phrase: string) => validateProposedEdits({
      baseText: others.map((name) => `Item ${name}.`).join(' ') + ' ' + words, pins: [], keepOutPhrases: ['Umbra', phrase],
      rawEdits: [...others.map((name) => edit(name, 'one')), ...edits],
    });
    const hall = [edit('Green', 'Cedar'), edit('Oak', 'Elm'), edit('Hall', 'School')];
    // With all three edits the post says "Cedar Elm School", but the writer can switch the middle one off.
    expect(check('Near Green Oak Hall.', hall, 'cedar oak school').validatedEdits).toEqual([]);
    expect(check('Near Green\n\nOak\u200B Hall.', hall, 'cedar oak school').validatedEdits).toEqual([]);
    expect(check('Near Green Oak Hall.', hall, 'Cedar School').validatedEdits).toHaveLength(13);
    const long = [edit('Red', 'We'), edit('fox', 'two'), edit('ran', 'met'), edit('far', 'out'), edit('off', 'at'), edit('now', 'noon')];
    expect(check('Red fox ran far off now.', long, 'We fox met far at noon').validatedEdits).toEqual([]);
    expect(check('Red fox ran far off now.', long, 'We fox met far at dawn').validatedEdits).toHaveLength(16);
  });

  it('stays fast when 16 neighbouring sentences change or go', () => {
    const sentences = Array.from({ length: 16 }, (_, i) => `Sentence ${String.fromCharCode(65 + i)} has ordinary prose that runs on for a while and names a detail.`);
    const baseText = sentences.join(' ') + ' ' + 'filler '.repeat(500);
    for (const replacementText of ['', 'It has a detail.']) {
      const rawEdits = sentences.map((originalText) => ({ originalText, replacementText, category: 'remove_clue' as const, rationale: 'General wording.' }));
      const started = performance.now();
      const result = validateProposedEdits({ baseText, rawEdits, pins: [], keepOutPhrases: ['Acme Holdings', 'Cedar School', 'T. J. Marsh', 'Umbra'] });
      expect(performance.now() - started).toBeLessThan(100);
      expect(result.validatedEdits).toHaveLength(16);
    }
  });

  it('rejects edits that together make the post too long or leave nothing of it', () => {
    const edit = (originalText: string, replacementText: string) =>
      ({ originalText, replacementText, category: 'remove_clue' as const, rationale: 'General wording.' });
    const words = Array.from({ length: 12 }, (_, i) => `Word${String.fromCharCode(65 + i)}`);
    const nearlyFull = words.join(' ') + ' ' + 'x'.repeat(LIMITS.MAX_DRAFT_CHARS - 172);
    for (const count of [2, 12]) {
      const longer = words.slice(0, count).map((word) => edit(word, 'a'.repeat(60)));
      const check = (rawEdits: typeof longer, baseText: string) => validateProposedEdits({ baseText, rawEdits, pins: [], keepOutPhrases: [] });
      expect(check(longer.slice(0, 1), nearlyFull).validatedEdits).toHaveLength(1);
      expect(check(longer, nearlyFull).validatedEdits).toEqual([]);
      expect(check(longer, nearlyFull).rejectedEdits.at(-1)!.reason).toContain('length limits');
      const gone = words.slice(0, count).map((word) => edit(word, ''));
      expect(check(gone, words.slice(0, count).join(' ')).validatedEdits).toEqual([]);
    }
  });

  it('diffs one changed phrase in a long draft', () => {
    const longDraft = Array.from({ length: 14 }, (_, i) => `Sentence ${i} mentions ClueToken${String(i + 1).padStart(2, '0')}.`).join(' ') + ' filler'.repeat(600);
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

  it('writes "a" or "an" by the sound of the next word in a hint', () => {
    for (const [raw, hint] of [['a university', 'a university'], ['an university', 'a university'], ['A hourly job', 'an hourly job'], ['an hour', 'an hour'],
      ['an honest workplace', 'an honest workplace'], ['a one-person team', 'a one-person team'], ['a union group', 'a union group'], ['a unique role', 'a unique role'],
      ['a generic office', 'an office'], ['an unspecified city', 'a city'], ['a uninteresting job', 'an uninteresting job'], ['a hospital', 'a hospital']]) {
      expect(sanitizeBroadenHint(raw!), raw).toBe(hint);
    }
  });

  it('reads a model reply that quotes a post with a code fence', () => {
    const reply = { attributes: [{ exactQuote: 'Deploys are ```npm run ship``` and prayer.' }] };
    expect(extractJsonFromModelText(JSON.stringify(reply))).toEqual(reply);
    expect(extractJsonFromModelText('```json\n' + JSON.stringify(reply) + '\n```')).toEqual(reply);
    expect(extractJsonFromModelText('Here you go: ' + JSON.stringify(reply))).toEqual(reply);
    expect(extractJsonFromModelText('```json\n{"a":1}\n```\nUse {care}.')).toEqual({ a: 1 });
    expect(() => extractJsonFromModelText('{"a":[1,')).toThrow('malformed JSON');
  });
});
