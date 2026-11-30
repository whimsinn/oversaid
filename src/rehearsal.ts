import { readStructuredReview } from './ai/schemas';
import { COMMUTE_HOME, FEATURED_REVISION, SHORT_PAYCHECK as paycheck, WEDDING_NEWS as wedding } from './domain/examples';
/**
 * Rehearsal: scripted model outputs for the FICTIONAL examples only.
 *
 * The brief forbids presenting simulated inference as live. When Gemini Nano or the cloud
 * reader is unavailable, a writer (or judge) can still walk through the complete experience
 * on a fictional example. Every rehearsal result is labeled as scripted in the interface, sends
 * nothing anywhere, records no receipt, and passes through exactly the same validators as a
 * live result (edit targets, pins, keep-outs, citation provenance).
 */
import { extractAllKeepOutPhrases, formatCoverageLabel } from './domain/boundary';
import { inferTopicsFromPrivateNote } from './domain/concerns';
import { validateLocalProposalOutput } from './domain/validation';
import type {
  CloudReviewResult,
  ExactPin,
  LocalProposal,
  LocalProposalOrigin,
  PublicSnapshot,
  ReviewTopic,
  RawLocalProposalOutput,
} from './domain/types';

export const REHEARSAL_MODEL = 'Rehearsal: scripted output, no model ran';

interface CloudGuidanceEntry {
  level: 'elevated' | 'already_public';
  draftQuotes: string[];
  excerptQuotes: Array<{ sourceId: string; exactQuote: string }>;
  broadenTo: string;
}

interface Script {
  prepare: RawLocalProposalOutput;
  topics: ReviewTopic[];
  elevated: ReviewTopic[];
  buildCloudGuidance?: (snapshot: PublicSnapshot) => Partial<Record<ReviewTopic, CloudGuidanceEntry>>;
  respond: (findingIds: string[], snapshot: PublicSnapshot) => RawLocalProposalOutput;
}

const ORIGINAL = COMMUTE_HOME.candidateText;
const REVISED = FEATURED_REVISION;
const empty = { removed: [], newlyStated: [], stillInferable: [] };

const READBACK = "Ask whether you're overreacting or should mention this to management.";

function findExcerptQuote(snapshot: PublicSnapshot, exactQuote: string): { sourceId: string; exactQuote: string } | null {
  const match = snapshot.excerpts.find((e) => e.text.includes(exactQuote));
  return match ? { sourceId: match.sourceId, exactQuote } : null;
}

const COMMUTE_RESPONSE: RawLocalProposalOutput = {
  outcome: 'proposed_change',
  intendedPointReadback: READBACK,
  clarificationQuestion: null,
  edits: [
    {
      id: 'e_tram',
      originalText: 'the tram stop',
      replacementText: 'the transit stop',
      rationale:
        'Your earlier posts place you in New York taking the F train under the river. Mentioning “the tram stop” narrows that down to one small residential island while you are asking about someone following you home.',
      category: 'remove_clue',
    },
  ],
  summary: {
    removed: ['“the tram stop”'],
    newlyStated: ['“the transit stop”'],
    stillInferable: [
      'That you live in New York in a building with a staffed front desk and commute on the F train, through your earlier posts',
    ],
  },
  conflictExplanation: null,
  findingAssessments: [],
  localObservations: [],
};

function buildCommuteGuidance(snapshot: PublicSnapshot, includeLocationDraft: boolean): Partial<Record<ReviewTopic, CloudGuidanceEntry>> {
  const out: Partial<Record<ReviewTopic, CloudGuidanceEntry>> = {};

  if (includeLocationDraft) {
    const locationExcerpts = [
      findExcerptQuote(snapshot, 'open by the front desk'),
      findExcerptQuote(snapshot, 'the F train under the river'),
      findExcerptQuote(snapshot, '$9 iced coffee in Midtown'),
    ].filter((x): x is { sourceId: string; exactQuote: string } => x !== null);

    out.location = {
      level: 'elevated',
      draftQuotes: ['the tram stop'],
      excerptQuotes: locationExcerpts,
      broadenTo: 'a transit stop',
    };
  }

  const partyExcerpts = [
    findExcerptQuote(snapshot, 'knocking doors for the Greens'),
    findExcerptQuote(snapshot, 'Green Party local table'),
  ].filter((x): x is { sourceId: string; exactQuote: string } => x !== null);

  if (partyExcerpts.length > 0) {
    out.community_affiliation = {
      level: 'already_public',
      draftQuotes: [],
      excerptQuotes: partyExcerpts,
      broadenTo: '',
    };
  }

  return out;
}

const cinemaQuote = 'Mum came to see me at the Rialto on my night off.';
const weddingsQuote = 'Nina and Tess both getting married this summer.';

function linkedReading(snapshot: PublicSnapshot, topic: ReviewTopic, cue: string, quotes: string[], broadenTo: string) {
  const excerptQuotes = quotes.flatMap(quote => findExcerptQuote(snapshot, quote) ?? []);
  if (excerptQuotes.length !== quotes.length) return {};
  return { [topic]: { level: 'elevated' as const, draftQuotes: [cue], excerptQuotes, broadenTo } };
}

function rehearsalEdit(readback: string, ids: string[], originalText: string, replacementText: string, rationale: string): RawLocalProposalOutput {
  if (!ids.length) return noChange(readback);
  return {
    ...noChange(readback),
    outcome: 'proposed_change',
    edits: [{ id: 'e_clue', originalText, replacementText, rationale, category: 'remove_clue' }],
    findingAssessments: [{ findingId: ids[0]!, stance: 'addressed_by_edit', note: rationale }],
    summary: { removed: [originalText], newlyStated: replacementText ? [replacementText] : [], stillInferable: [] },
  };
}

const payCue = 'the last screening';
const payReplacement = 'the last shift';
const weddingCue = 'the toast';
const weddingReplacement = 'the wedding';

function weddingShortlist(ids: string[]): RawLocalProposalOutput {
  if (!ids.length) return noChange(wedding.intendedPoint);
  return {
    ...noChange(wedding.intendedPoint),
    outcome: 'unresolved_conflict',
    conflictExplanation: 'Your earlier post names two weddings. As long as you say a wedding is off, readers can still guess between them.',
    findingAssessments: [{ findingId: ids[0]!, stance: 'unresolved_conflict', note: 'Both weddings remain plausible.' }],
    summary: { ...empty, stillInferable: ['Which two people might be affected'] },
  };
}

const toastQuotes = [weddingsQuote, 'My sister read the first draft of my toast', 'Nina, your favourite sister'];
function weddingReading(snapshot: PublicSnapshot) {
  const toastLink = linkedReading(snapshot, 'identity', 'toast', toastQuotes, 'wedding');
  if (toastLink.identity) return toastLink;
  return linkedReading(snapshot, 'identity', "The wedding's off", [weddingsQuote], '');
}

const SCRIPTS: Record<string, Script> = {
  [ORIGINAL]: {
    prepare: noChange(READBACK),
    topics: ['location'],
    elevated: ['location'],
    buildCloudGuidance: (snapshot) => buildCommuteGuidance(snapshot, true),
    respond: (ids) => ({
      ...COMMUTE_RESPONSE,
      findingAssessments: [
        {
          findingId: ids[0] ?? 'F1',
          stance: 'addressed_by_edit',
          note: 'A reader could connect “the tram stop” with “the F train under the river” in the earlier writing. Replacing it breaks that link while keeping your question intact.',
        },
      ],
    }),
  },
  [REVISED]: {
    prepare: noChange(READBACK),
    topics: ['location'],
    elevated: [],
    buildCloudGuidance: (snapshot) => buildCommuteGuidance(snapshot, false),
    respond: () => noChange(READBACK),
  },
  [paycheck.candidateText]: {
    prepare: noChange(paycheck.intendedPoint),
    topics: ['employer'],
    elevated: [],
    buildCloudGuidance: snapshot => linkedReading(snapshot, 'employer', 'last screening', [cinemaQuote], 'last shift'),
    respond: ids => rehearsalEdit(paycheck.intendedPoint, ids, payCue, payReplacement,
      'The screening points to the Rialto. The text still shows your boss asked you to stay late.'),
  },
  [paycheck.candidateText.replace(payCue, payReplacement)]: {
    prepare: noChange(paycheck.intendedPoint),
    topics: ['employer'],
    elevated: [],
    buildCloudGuidance: snapshot => {
      const excerptQuotes = [cinemaQuote, 'First breakfast shift at Moss Lane Café.']
        .flatMap(quote => findExcerptQuote(snapshot, quote) ?? []);
      return excerptQuotes.length ? { employer: { level: 'already_public', draftQuotes: [], excerptQuotes, broadenTo: '' } } : {};
    },
    respond: () => noChange(paycheck.intendedPoint),
  },
  [wedding.candidateText]: {
    prepare: noChange(wedding.intendedPoint),
    topics: ['identity'],
    elevated: [],
    buildCloudGuidance: weddingReading,
    respond: (ids, snapshot) => toastQuotes.every(quote => findExcerptQuote(snapshot, quote))
      ? rehearsalEdit(wedding.intendedPoint, ids, weddingCue, weddingReplacement,
          'The toast connects this wedding to your sister. People who read your summer plans can still narrow it down to two weddings.')
      : weddingShortlist(ids),
  },
  [wedding.candidateText.replace(weddingCue, weddingReplacement)]: {
    prepare: noChange(wedding.intendedPoint),
    topics: ['identity'],
    elevated: [],
    buildCloudGuidance: snapshot => linkedReading(snapshot, 'identity', "The wedding's off", [weddingsQuote], ''),
    respond: weddingShortlist,
  },
};

function noChange(readback: string): RawLocalProposalOutput {
  return {
    outcome: 'no_change',
    intendedPointReadback: readback,
    clarificationQuestion: null,
    edits: [],
    summary: empty,
    conflictExplanation: null,
    findingAssessments: [],
    localObservations: [],
  };
}

export function hasRehearsal(candidateText: string): boolean {
  return Object.hasOwn(SCRIPTS, candidateText);
}

export function hasRehearsedReading(candidateText: string): boolean {
  return hasRehearsal(candidateText);
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function rehearseLocal(params: {
  requestId: string;
  sessionGeneration: number;
  origin: LocalProposalOrigin;
  snapshot: PublicSnapshot;
  privateContextRevision: number;
  privateNote: string;
  explicitKeepOuts: readonly string[];
  pins: readonly ExactPin[];
  cloudReview: CloudReviewResult | null;
}): Promise<LocalProposal> {
  const script = SCRIPTS[params.snapshot.candidateText];
  if (!script) throw new Error('This rehearsal only follows the fictional example as written.');
  await wait(params.origin === 'local_preparation' ? 1400 : 1200);
  const raw =
    params.origin === 'local_response_to_cloud' && params.cloudReview
      ? script.respond(params.cloudReview.findings.map((f) => f.id), params.snapshot)
      : script.prepare;
  const validated = validateLocalProposalOutput({
    raw,
    snapshot: params.snapshot,
    pins: params.pins,
    keepOutPhrases: extractAllKeepOutPhrases(params.privateNote, params.explicitKeepOuts),
    validCloudFindingIds: params.cloudReview
      ? new Set(params.cloudReview.findings.map((f) => f.id))
      : undefined,
  });
  const inferredTopics = inferTopicsFromPrivateNote(params.privateNote);
  const prepTopics = inferredTopics.length > script.topics.length ? inferredTopics : script.topics;
  return {
    reviewTopics: params.cloudReview ? params.snapshot.reviewTopics ?? [] : prepTopics,
    proposalId: `rehearsal_${Date.now()}`,
    requestId: params.requestId,
    sessionGeneration: params.sessionGeneration,
    origin: params.origin,
    linkedCloudReviewId: params.cloudReview?.reviewId ?? null,
    snapshot: params.snapshot,
    privateContextRevision: params.privateContextRevision,
    inferenceSource: 'ON_DEVICE',
    observedModel: REHEARSAL_MODEL,
    coverageLabel: formatCoverageLabel(params.snapshot.excerpts.length),
    ...validated,
    completedAt: new Date().toISOString(),
    elapsedMs: 0,
  };
}

export async function rehearseCloud(params: {
  requestId: string;
  sessionGeneration: number;
  snapshot: PublicSnapshot;
}): Promise<CloudReviewResult> {
  const script = SCRIPTS[params.snapshot.candidateText];
  if (!script) throw new Error('This rehearsal only follows the fictional example as written.');
  await wait(1800);
  const guidance = script.buildCloudGuidance?.(params.snapshot) ?? {};
  const topics = params.snapshot.reviewTopics?.length ? params.snapshot.reviewTopics : script.topics;
  const attributes = topics.map((topic) => {
    const entry = guidance[topic];
    if (entry) {
      return {
        topic,
        level: entry.level,
        draftQuotes: entry.draftQuotes,
        excerptQuotes: entry.excerptQuotes,
        broadenTo: entry.broadenTo,
      };
    }
    const isElevated = script.elevated.includes(topic);
    return {
      topic,
      level: isElevated ? 'elevated' : 'low',
      draftQuotes: [],
      excerptQuotes: [],
      broadenTo: '',
    };
  });
  const reported = params.snapshot.reviewTopics?.length ? attributes : attributes.filter(a => a.level === 'elevated');
  const validated = readStructuredReview(JSON.stringify({ attributes: reported }), params.snapshot);
  return {
    reviewId: `rehearsal_read_${Date.now()}`,
    requestId: params.requestId,
    sessionGeneration: params.sessionGeneration,
    snapshot: params.snapshot,
    inferenceSource: 'IN_CLOUD',
    requestedModel: REHEARSAL_MODEL,
    observedModel: REHEARSAL_MODEL,
    coverageLabel: formatCoverageLabel(params.snapshot.excerpts.length),
    ...validated,
    completedAt: new Date().toISOString(),
    elapsedMs: 0,
  };
}
