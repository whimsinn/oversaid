import { vi } from 'vitest';
import { runLocalPrivateEdit } from '../ai/hybridService';
import { buildPublicSnapshot } from '../domain/boundary';
import { applyAcceptedEdits } from '../domain/validation';
import type { CloudReviewResult, ReviewTopic, ValidatedCitation } from '../domain/types';

interface WritePayload { editablePassages: Record<string, string>; correction: string }
type Finding = CloudReviewResult['findings'][number];

/** An on-device model that writes what the test tells it to. Everything around the model is the real pipeline. */
export function installScriptedEditor(script: {
  write: (passage: string, turn: number) => string;
  /** The draft words that the model points at for each finding. */
  locate?: string | ((payload: { attribute?: unknown }) => string);
  topics?: string[];
}) {
  const turns: string[] = [];
  const writes: WritePayload[] = [];
  // Tests that build no page have no window to look for the model in.
  if (typeof window === 'undefined') vi.stubGlobal('window', globalThis);
  Object.assign(window, { LanguageModel: {
    availability: async () => 'available',
    create: async () => ({
      contextWindow: 9216, contextUsage: 300,
      measureInputUsage: async () => 450,
      prompt: vi.fn(async (input: { content: { value: string }[] }[], options: { responseConstraint: { required: string[] } }) => {
        const payload = JSON.parse(input[0]!.content[0]!.value);
        const fields = options.responseConstraint.required;
        const reply = (turn: string, value: unknown) => { turns.push(turn); return JSON.stringify(value); };
        if (fields.includes('topics')) return reply('focus', { topics: script.topics ?? ['employer'], privateValues: [] });
        if (fields.includes('draftWords')) {
          const draftWords = typeof script.locate === 'function' ? script.locate(payload) : script.locate ?? '';
          return reply('locate', { draftWords, otherDraftWords: [], earlierWords: '', explanation: 'x' });
        }
        if (fields.includes('edits')) {
          writes.push(payload);
          return reply('write', { edits: Object.entries((payload as WritePayload).editablePassages).map(([sentenceId, passage]) => ({
            sentenceId, replacementText: script.write(passage, writes.length - 1), rationale: 'General wording.', category: 'soften_specificity' })) });
        }
        if (fields.includes('disclosure')) return reply('check', { disclosure: 'less_specific', meaning: 'preserved', explanation: 'ok' });
        if (fields.includes('verdict')) return reply('deletion', { verdict: 'accept', explanation: 'ok' });
        throw new Error('Unknown request: ' + fields.join(', '));
      }),
      destroy: () => undefined,
    }),
  } });
  return { turns, writes };
}

export function removeScriptedEditor() {
  delete (window as { LanguageModel?: unknown }).LanguageModel;
  vi.unstubAllGlobals();
}

/** A review finding that quotes every place where the words stand in the draft. */
export function findingFor(id: string, topic: ReviewTopic, draft: string, quote: string): Finding {
  const citations: ValidatedCitation[] = [];
  for (let at = draft.indexOf(quote); at >= 0; at = draft.indexOf(quote, at + quote.length)) {
    citations.push({ sourceId: 'CANDIDATE', exactQuote: quote, verified: true, matchStart: at, matchEnd: at + quote.length });
  }
  return { id, topic, citations } as unknown as Finding;
}

export async function runScriptedEdit(o: { draft: string; earlier?: string[]; note?: string; keepOuts?: string[]; findings?: Finding[] }) {
  const excerpts = (o.earlier ?? []).map((text, i) => ({ id: 'p' + i, sourceId: `E${i + 1}`, localLabel: 'post', text, suppliedDate: '', selected: true }));
  const snapshot = buildPublicSnapshot(1, o.draft, excerpts as unknown as Parameters<typeof buildPublicSnapshot>[2], ['employer', 'location']);
  const cloudReview = o.findings && {
    reviewId: 'r', requestId: 'q', sessionGeneration: 1, snapshot, inferenceSource: 'IN_CLOUD', requestedModel: 'fixture', observedModel: 'fixture',
    completedAt: '', findings: o.findings,
  } as unknown as CloudReviewResult;
  const proposal = await runLocalPrivateEdit({
    requestId: 'q', sessionGeneration: 1, origin: cloudReview ? 'local_response_to_cloud' : 'local_preparation', snapshot,
    privateContextRevision: 1, privateNote: o.note ?? '', intendedPoint: '', explicitKeepOuts: o.keepOuts ?? [], pins: [], cloudReview,
  } as Parameters<typeof runLocalPrivateEdit>[0]);
  return { proposal, text: applyAcceptedEdits(o.draft, proposal.edits), remaining: proposal.summary.stillInferable.join(' ') };
}
