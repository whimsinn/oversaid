import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalProposal } from '../../domain/types';

/** What the stand-in for the on-device editor writes into the post it prepares. */
let prepared = (draft: string, _privateNote: string) => draft;
/** The edits that the stand-in reports as rejected. */
let rejectedEdits: LocalProposal['rejectedEdits'] = [];

vi.mock('../../ai/hybridService', () => ({
  checkLocalRuntimeStatus: async () => ({ chromeVersion: null, availability: 'available' }),
  runApprovedCloudReview: async ({ onDispatch }: { onDispatch: () => void }) => {
    onDispatch();
    return { inferenceSource: 'IN_CLOUD', findings: [] };
  },
  runLocalPrivateEdit: async ({ snapshot, privateNote }: { snapshot: { candidateText: string }; privateNote: string }) => {
    const text = snapshot.candidateText;
    return {
      inferenceSource: 'ON_DEVICE', outcome: 'proposed_change', reviewTopics: [], rejectedEdits, findingAssessments: [],
      summary: { removed: [], newlyStated: [], stillInferable: [] }, conflictExplanation: null,
      edits: [{ id: 'e', originalText: text, replacementText: prepared(text, privateNote), rationale: '', category: 'remove_clue', start: 0, end: text.length, accepted: true }],
    } satisfies Partial<LocalProposal>;
  },
}));

import { segmentSentences } from '../../domain/boundary';
import { FROZEN_EVAL_CASES } from '../cases';
import { runSingleEvaluationWorkflow } from '../runner';

describe('Evaluation records', () => {
  beforeEach(() => { prepared = (draft) => draft; rejectedEdits = []; });

  it('report the private boundary as honored for every case that sends only public text', async () => {
    for (const evalCase of FROZEN_EVAL_CASES) {
      for (const workflow of ['all_local', 'hybrid_alias'] as const) {
        const run = await runSingleEvaluationWorkflow(evalCase, workflow);
        expect([run.status, run.error, run.transmittedToCloud.includedPrivateContext, run.deterministicChecks.privateBoundaryHonored],
          `${evalCase.id} ${workflow}`).toEqual(['completed', null, false, true]);
      }
    }
  });

  it('report a breach when one sentence of the private note or one keep-out reaches the cloud', async () => {
    const evalCase = FROZEN_EVAL_CASES[0]!;
    for (const leak of [(note: string) => segmentSentences(note)[0]!, () => 'My spouse agrees.']) {
      prepared = (draft, note) => `${draft} ${leak(note)}`;
      const run = await runSingleEvaluationWorkflow(evalCase, 'hybrid_alias');
      expect(run.status).toBe('completed');
      expect(run.transmittedToCloud.includedPrivateContext).toBe(true);
      expect(run.deterministicChecks.privateBoundaryHonored).toBe(false);
    }
  });

  it('count rejected edits, and claim no number of rejected findings', async () => {
    rejectedEdits = [{ originalText: 'a', replacementText: 'b', reason: 'x' }, { originalText: 'a', replacementText: 'c', reason: 'x' }];
    for (const workflow of ['all_local', 'hybrid_alias'] as const) {
      const { stageOutputs } = await runSingleEvaluationWorkflow(FROZEN_EVAL_CASES[0]!, workflow);
      expect(stageOutputs.rejectedEditsCount, workflow).toBe(2);
      expect(stageOutputs, workflow).not.toHaveProperty('rejectedFindingsCount');
    }
  });
});
