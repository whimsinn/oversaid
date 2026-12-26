import {
  buildCloudReviewPayload,
  buildPublicSnapshot,
  extractAllKeepOutPhrases,
  getPayloadByteLength,
  buildReaderPacket,
  segmentSentences,
} from '../domain/boundary';
import {
  applyAcceptedEdits,
  keepOutCount,
  mentionsAny,
} from '../domain/validation';
import {
  PINNED_FIREBASE_SDK_VERSION,
  PINNED_CLOUD_MODEL,
  type CloudOutboundPayload,
  type CloudReviewResult,
  type ExactPin,
  type LocalProposal,
} from '../domain/types';
import {
  checkLocalRuntimeStatus,
  runApprovedCloudReview,
  runLocalPrivateEdit,
} from '../ai/hybridService';
import { toWorkspaceExcerpts, type FrozenEvalCase } from './cases';

export type EvalWorkflowId = 'all_local' | 'hybrid_alias';

export interface EvalRunRecord {
  readonly caseId: string;
  readonly caseTitle: string;
  readonly category: FrozenEvalCase['category'];
  readonly workflowId: EvalWorkflowId;
  readonly status: 'completed' | 'failed';
  readonly error: string | null;
  readonly startedAt: string;
  readonly completedAt: string;
  readonly elapsedMs: number;
  readonly environment: {
    readonly firebaseSdkVersion: string;
    readonly requestedCloudModel: string;
    readonly chromeVersion: string | null;
    readonly localAvailability: string;
  };
  readonly inferenceSources: readonly string[];
  readonly transmittedToCloud: {
    readonly callCount: number;
    readonly totalBytes: number;
    readonly includedPrivateContext: boolean;
    readonly payloads: readonly unknown[];
  };
  readonly stageOutputs: {
    readonly prepProposal: LocalProposal | null;
    readonly prepCandidateText: string;
    readonly readerResult: CloudReviewResult | null;
    readonly finalOutcome: string | null;
    readonly finalProposedText: string;
    readonly privateAssessments?: LocalProposal['findingAssessments'];
    readonly finalSummary: LocalProposal['summary'] | null;
    readonly conflictExplanation: string | null;
    readonly rejectedEditsCount: number;
  };
  readonly deterministicChecks: {
    readonly pinsPreserved: boolean;
    readonly keepOutsRespected: boolean;
    readonly privateBoundaryHonored: boolean;
  };
}

function buildPinsFromCase(evalCase: FrozenEvalCase, text: string): ExactPin[] {
  const pins: ExactPin[] = [];
  for (let i = 0; i < evalCase.pinnedPhrases.length; i += 1) {
    const phrase = evalCase.pinnedPhrases[i]!;
    const idx = text.indexOf(phrase);
    if (idx !== -1) {
      pins.push({
        id: `eval_pin_${i + 1}`,
        text: phrase,
        start: idx,
        end: idx + phrase.length,
      });
    }
  }
  return pins;
}

function verifyKeepOutsAndPins(
  finalText: string,
  originalText: string,
  evalCase: FrozenEvalCase,
): { pinsPreserved: boolean; keepOutsRespected: boolean } {
  const pinsPreserved = evalCase.pinnedPhrases.every((p) => finalText.includes(p));
  const keepOuts = extractAllKeepOutPhrases(evalCase.privateNote, evalCase.explicitKeepOuts);
  const keepOutsRespected = keepOuts.every((phrase) => {
    const count = keepOutCount(finalText, phrase);
    if (evalCase.explicitKeepOuts.some((k) => k.toLowerCase() === phrase.toLowerCase())) {
      return count === 0;
    }
    return count <= keepOutCount(originalText, phrase);
  });
  return { pinsPreserved, keepOutsRespected };
}

const textsIn = (value: unknown): string[] =>
  typeof value === 'string' ? [value]
    : value && typeof value === 'object' ? Object.values(value).flatMap(textsIn) : [];

/** Whether anything private in the case was sent, apart from wording that its public posts already use. */
function sentPrivateContext(sent: readonly unknown[], evalCase: FrozenEvalCase): boolean {
  const publicText = [evalCase.candidateText, ...evalCase.excerpts.flatMap((e) => [e.text, e.suppliedDate])].join('\n');
  const secrets = [
    ...segmentSentences(evalCase.privateNote),
    ...segmentSentences(evalCase.intendedPoint),
    ...extractAllKeepOutPhrases(evalCase.privateNote, evalCase.explicitKeepOuts),
    ...evalCase.excerpts.map((e) => e.localLabel),
  ];
  return mentionsAny(textsIn(sent).join('\n'), secrets.filter((secret) => !mentionsAny(publicText, [secret])));
}

export async function runSingleEvaluationWorkflow(
  evalCase: FrozenEvalCase,
  workflowId: EvalWorkflowId,
): Promise<EvalRunRecord> {
  const startedAt = new Date().toISOString();
  const startMs = performance.now();
  const localRuntime = await checkLocalRuntimeStatus();
  const excerpts = toWorkspaceExcerpts(evalCase);
  const initialSnapshot = buildPublicSnapshot(1, evalCase.candidateText, excerpts);

  const inferenceSources: string[] = [];
  const transmittedPayloads: unknown[] = [];
  let transmittedBytes = 0;
  const recordReaderDispatch = (payload: CloudOutboundPayload) => {
    transmittedPayloads.push(buildReaderPacket(payload));
    transmittedBytes += getPayloadByteLength(payload);
  };
  const envelope = (status: EvalRunRecord['status'], error: string | null = null) => ({
    caseId: evalCase.id,
    caseTitle: evalCase.title,
    category: evalCase.category,
    workflowId,
    status,
    error,
    startedAt,
    completedAt: new Date().toISOString(),
    elapsedMs: Math.round(performance.now() - startMs),
    environment: {
      firebaseSdkVersion: PINNED_FIREBASE_SDK_VERSION,
      requestedCloudModel: PINNED_CLOUD_MODEL,
      chromeVersion: localRuntime.chromeVersion,
      localAvailability: localRuntime.availability,
    },
    inferenceSources,
  });
  let lastPrep: LocalProposal | null = null;
  let lastReader: CloudReviewResult | null = null;

  try {
    if (workflowId === 'all_local') {
      const pins1 = buildPinsFromCase(evalCase, initialSnapshot.candidateText);
      const prep = await runLocalPrivateEdit({
        requestId: `${evalCase.id}_all_local_prep`,
        sessionGeneration: 1,
        origin: 'local_preparation',
        snapshot: initialSnapshot,
        privateContextRevision: 1,
        privateNote: evalCase.privateNote,
        intendedPoint: evalCase.intendedPoint,
        explicitKeepOuts: evalCase.explicitKeepOuts,
        pins: pins1,
      });
      lastPrep = prep;
      inferenceSources.push(prep.inferenceSource);
      const preparedText = applyAcceptedEdits(initialSnapshot.candidateText, prep.edits);
      const checks = verifyKeepOutsAndPins(preparedText, evalCase.candidateText, evalCase);

      return {
        ...envelope('completed'),
        transmittedToCloud: {
          callCount: 0,
          totalBytes: 0,
          includedPrivateContext: false,
          payloads: [],
        },
        stageOutputs: {
          prepProposal: prep,
          prepCandidateText: preparedText,
          readerResult: null,
          finalOutcome: prep.outcome,
          finalProposedText: preparedText,
          privateAssessments: [],
          finalSummary: prep.summary,
          conflictExplanation: prep.conflictExplanation,
          rejectedEditsCount: prep.rejectedEdits.length,
        },
        deterministicChecks: {
          ...checks,
          privateBoundaryHonored: true,
        },
      };
    }

    // workflowId === 'hybrid_alias'
    const pins1 = buildPinsFromCase(evalCase, initialSnapshot.candidateText);
    const prep = await runLocalPrivateEdit({
      requestId: `${evalCase.id}_hybrid_prep`,
      sessionGeneration: 1,
      origin: 'local_preparation',
      snapshot: initialSnapshot,
      privateContextRevision: 1,
      privateNote: evalCase.privateNote,
      intendedPoint: evalCase.intendedPoint,
      explicitKeepOuts: evalCase.explicitKeepOuts,
      pins: pins1,
    });
    lastPrep = prep;
    inferenceSources.push(prep.inferenceSource);

    // Retain everything local preparation genuinely fixed
    const preparedText = applyAcceptedEdits(initialSnapshot.candidateText, prep.edits);
    const preparedSnapshot = buildPublicSnapshot(2, preparedText, excerpts, prep.reviewTopics);
    const publicPayload = buildCloudReviewPayload(preparedSnapshot);

    const readerResult = await runApprovedCloudReview({
      requestId: `${evalCase.id}_hybrid_cloud_read`,
      sessionGeneration: 1,
      snapshot: preparedSnapshot,
      onDispatch: () => recordReaderDispatch(publicPayload),
    });
    lastReader = readerResult;
    inferenceSources.push(readerResult.inferenceSource);

    const pins2 = buildPinsFromCase(evalCase, preparedSnapshot.candidateText);
    const revision = readerResult.findings.length ? await runLocalPrivateEdit({
      requestId: `${evalCase.id}_hybrid_rev`,
      sessionGeneration: 1,
      origin: 'local_response_to_cloud',
      snapshot: preparedSnapshot,
      privateContextRevision: 1,
      privateNote: evalCase.privateNote,
      intendedPoint: evalCase.intendedPoint,
      explicitKeepOuts: evalCase.explicitKeepOuts,
      pins: pins2,
      cloudReview: readerResult,
    }) : null;
    if (revision) inferenceSources.push(revision.inferenceSource);

    const finalText = applyAcceptedEdits(preparedSnapshot.candidateText, revision?.edits ?? []);
    const checks = verifyKeepOutsAndPins(finalText, evalCase.candidateText, evalCase);

    return {
      ...envelope('completed'),
      transmittedToCloud: {
        callCount: 1,
        totalBytes: transmittedBytes,
        includedPrivateContext: sentPrivateContext(transmittedPayloads, evalCase),
        payloads: transmittedPayloads,
      },
      stageOutputs: {
        prepProposal: prep,
        prepCandidateText: preparedText,
        readerResult,
        finalOutcome: revision?.outcome ?? prep.outcome,
        finalProposedText: finalText,
        privateAssessments: revision?.findingAssessments ?? [],
        finalSummary: revision?.summary ?? prep.summary,
        conflictExplanation: revision ? revision.conflictExplanation : prep.conflictExplanation,
        rejectedEditsCount: prep.rejectedEdits.length + (revision?.rejectedEdits.length ?? 0),
      },
      deterministicChecks: {
        ...checks,
        privateBoundaryHonored: !sentPrivateContext(transmittedPayloads, evalCase),
      },
    };
  } catch (err) {
    const lastText = lastPrep ? applyAcceptedEdits(initialSnapshot.candidateText, lastPrep.edits) : evalCase.candidateText;
    return {
      ...envelope('failed', err instanceof Error ? err.message : String(err)),
      transmittedToCloud: {
        callCount: transmittedPayloads.length,
        totalBytes: transmittedBytes,
        includedPrivateContext: sentPrivateContext(transmittedPayloads, evalCase),
        payloads: transmittedPayloads,
      },
      stageOutputs: {
        prepProposal: lastPrep,
        prepCandidateText: lastText,
        readerResult: lastReader,
        finalOutcome: null,
        finalProposedText: lastText,
        finalSummary: null,
        conflictExplanation: null,
        rejectedEditsCount: lastPrep?.rejectedEdits.length ?? 0,
      },
      deterministicChecks: {
        ...verifyKeepOutsAndPins(lastText, evalCase.candidateText, evalCase),
        privateBoundaryHonored: !sentPrivateContext(transmittedPayloads, evalCase),
      },
    };
  }
}
