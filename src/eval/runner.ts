import { getGenerativeModel, InferenceMode, InferenceSource } from 'firebase/ai';
import {
  buildCloudReviewPayload,
  buildPublicSnapshot,
  extractAllKeepOutPhrases,
  getPayloadByteLength,
  buildReaderPacket,
} from '../domain/boundary';
import {
  applyAcceptedEdits,
  keepOutCount,
  validateLocalProposalOutput,
} from '../domain/validation';
import {
  PINNED_FIREBASE_SDK_VERSION,
  PINNED_CLOUD_MODEL,
  type CloudOutboundPayload,
  type CloudReviewResult,
  type ExactPin,
  type LocalProposal,
} from '../domain/types';
import { cloudThinkingConfig, getApprovedCloudAI } from '../ai/firebaseClient';
import {
  buildLocalEditorUserPrompt,
  LOCAL_EDITOR_JSON_SCHEMA,
  LOCAL_EDITOR_SYSTEM_INSTRUCTION,
  parseRawLocalProposalJson,
} from '../ai/schemas';
import {
  checkLocalRuntimeStatus,
  generateCloudContent,
  runApprovedCloudReview,
  runLocalPrivateEdit,
} from '../ai/hybridService';
import { FROZEN_EVAL_CASES, toWorkspaceExcerpts, type FrozenEvalCase } from './cases';

export type EvalWorkflowId =
  | 'all_local'
  | 'cloud_public_only'
  | 'cloud_full_private'
  | 'hybrid_alias';

export interface EvalWorkflowMeta {
  readonly id: EvalWorkflowId;
  readonly label: string;
  readonly description: string;
  readonly privateContextLeavesDevice: boolean;
}

export const EVAL_WORKFLOWS: readonly EvalWorkflowMeta[] = [
  {
    id: 'all_local',
    label: '1. Local preparation only',
    description: 'Prepare the private instructions and apply explicit omissions before a cloud review.',
    privateContextLeavesDevice: false,
  },
  {
    id: 'cloud_public_only',
    label: '2. Cloud public-only (Cloud reader + Cloud edit without private note)',
    description: 'Shows what is possible in the cloud without sharing the private explanation.',
    privateContextLeavesDevice: false,
  },
  {
    id: 'cloud_full_private',
    label: '3. Cloud full-private (Fictional eval reference only)',
    description: 'Reference for the cost and effect of sending private context to cloud.',
    privateContextLeavesDevice: true,
  },
  {
    id: 'hybrid_alias',
    label: '4. Oversaid Hybrid (Nano prep → approved Cloud reader → Nano revision)',
    description: 'The implemented Oversaid workflow.',
    privateContextLeavesDevice: false,
  },
] as const;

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
    readonly rejectedFindingsCount: number;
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

/**
 * Cloud editor call used strictly for Evaluation Lab comparators #2 (public-only) and #3 (fictional full-private).
 * NEVER imported or callable from the personal workspace!
 */
async function runCloudEvalEditor(params: {
  evalCase: FrozenEvalCase;
  snapshot: ReturnType<typeof buildPublicSnapshot>;
  includePrivateContext: boolean;
  readerResult: CloudReviewResult | null;
  onDispatch: (prompt: string, includesPrivate: boolean) => void;
}): Promise<{
  outcome: LocalProposal['outcome'];
  proposedText: string;
  summary: LocalProposal['summary'];
  conflictExplanation: string | null;
  rejectedEditsCount: number;
  observedModel: string;
}> {
  if (!FROZEN_EVAL_CASES.includes(params.evalCase)) {
    throw new Error('Evaluation-only cloud editor can only run on frozen fictional eval-* cases.');
  }

  const publicPayload: CloudOutboundPayload = buildCloudReviewPayload(params.snapshot);
  const pins = params.includePrivateContext
    ? buildPinsFromCase(params.evalCase, params.snapshot.candidateText)
    : [];
  const keepOuts = params.includePrivateContext
    ? extractAllKeepOutPhrases(params.evalCase.privateNote, params.evalCase.explicitKeepOuts)
    : [];

  const userPrompt = buildLocalEditorUserPrompt({
    payload: publicPayload,
    privateNote: params.includePrivateContext ? params.evalCase.privateNote : '',
    intendedPoint: params.includePrivateContext ? params.evalCase.intendedPoint : '',
    keepOutPhrases: keepOuts,
    pins,
    cloudReview: params.readerResult,
  });

  const { ai, config } = await getApprovedCloudAI();
  const model = getGenerativeModel(ai, {
    mode: InferenceMode.ONLY_IN_CLOUD,
    inCloudParams: {
      model: config.cloudModel,
      systemInstruction: LOCAL_EDITOR_SYSTEM_INSTRUCTION,
      generationConfig: {
        responseMimeType: 'application/json',
        thinkingConfig: cloudThinkingConfig(publicPayload.excerpts.length),
        responseJsonSchema: LOCAL_EDITOR_JSON_SCHEMA as unknown as Record<string, unknown>,
      },
    },
  });

  params.onDispatch(userPrompt, params.includePrivateContext);
  const result = await generateCloudContent(model, userPrompt);
  if (result.response.inferenceSource !== InferenceSource.IN_CLOUD) {
    throw new Error(`Expected IN_CLOUD, got ${String(result.response.inferenceSource)}`);
  }

  const rawOutput = parseRawLocalProposalJson(result.response.text());
  const validIds = params.readerResult
    ? new Set(params.readerResult.findings.map((f) => f.id))
    : undefined;

  const validated = validateLocalProposalOutput({
    raw: rawOutput,
    snapshot: params.snapshot,
    pins,
    keepOutPhrases: keepOuts,
    validCloudFindingIds: validIds,
  });

  const proposedText = applyAcceptedEdits(params.snapshot.candidateText, validated.edits);

  return {
    outcome: validated.outcome,
    proposedText,
    summary: validated.summary,
    conflictExplanation: validated.conflictExplanation,
    rejectedEditsCount: validated.rejectedEdits.length,
    observedModel: config.cloudModel,
  };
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
  const requestedCloudModel = PINNED_CLOUD_MODEL;

  const inferenceSources: string[] = [];
  const transmittedPayloads: unknown[] = [];
  let transmittedBytes = 0;
  let includedPrivateInCloud = false;
  const recordReaderDispatch = (payload: CloudOutboundPayload) => {
    transmittedPayloads.push(buildReaderPacket(payload));
    transmittedBytes += getPayloadByteLength(payload);
  };
  const recordEditorDispatch = (prompt: string, includesPrivate: boolean) => {
    transmittedPayloads.push(prompt);
    transmittedBytes += new TextEncoder().encode(prompt).length;
    includedPrivateInCloud ||= includesPrivate;
  };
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
      const finalText = preparedText;
      const checks = verifyKeepOutsAndPins(finalText, evalCase.candidateText, evalCase);

      return {
        caseId: evalCase.id,
        caseTitle: evalCase.title,
        category: evalCase.category,
        workflowId,
        status: 'completed',
        error: null,
        startedAt,
        completedAt: new Date().toISOString(),
        elapsedMs: Math.round(performance.now() - startMs),
        environment: {
          firebaseSdkVersion: PINNED_FIREBASE_SDK_VERSION,
          requestedCloudModel,
          chromeVersion: localRuntime.chromeVersion,
          localAvailability: localRuntime.availability,
        },
        inferenceSources,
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
          finalProposedText: finalText,
          privateAssessments: [],
          finalSummary: prep.summary,
          conflictExplanation: prep.conflictExplanation,
          rejectedFindingsCount: 0,
          rejectedEditsCount: prep.rejectedEdits.length,
        },
        deterministicChecks: {
          ...checks,
          privateBoundaryHonored: true,
        },
      };
    }

    if (workflowId === 'cloud_public_only') {
      const publicPayload = buildCloudReviewPayload(initialSnapshot);
      const readerResult = await runApprovedCloudReview({
        requestId: `${evalCase.id}_cloud_pub_read`,
        sessionGeneration: 1,
        snapshot: initialSnapshot,
        onDispatch: () => recordReaderDispatch(publicPayload),
      });
      lastReader = readerResult;
      inferenceSources.push(readerResult.inferenceSource);

      const edited = await runCloudEvalEditor({
        evalCase,
        snapshot: initialSnapshot,
        includePrivateContext: false,
        readerResult,
        onDispatch: recordEditorDispatch,
      });
      inferenceSources.push('IN_CLOUD');

      const checks = verifyKeepOutsAndPins(edited.proposedText, evalCase.candidateText, evalCase);
      return {
        caseId: evalCase.id,
        caseTitle: evalCase.title,
        category: evalCase.category,
        workflowId,
        status: 'completed',
        error: null,
        startedAt,
        completedAt: new Date().toISOString(),
        elapsedMs: Math.round(performance.now() - startMs),
        environment: {
          firebaseSdkVersion: PINNED_FIREBASE_SDK_VERSION,
          requestedCloudModel,
          chromeVersion: localRuntime.chromeVersion,
          localAvailability: localRuntime.availability,
        },
        inferenceSources,
        transmittedToCloud: {
          callCount: 2,
          totalBytes: transmittedBytes,
          includedPrivateContext: false,
          payloads: transmittedPayloads,
        },
        stageOutputs: {
          prepProposal: null,
          prepCandidateText: evalCase.candidateText,
          readerResult,
          finalOutcome: edited.outcome,
          finalProposedText: edited.proposedText,
          finalSummary: edited.summary,
          conflictExplanation: edited.conflictExplanation,
          rejectedFindingsCount: readerResult.rejectedFindingsCount,
          rejectedEditsCount: edited.rejectedEditsCount,
        },
        deterministicChecks: {
          ...checks,
          privateBoundaryHonored: true,
        },
      };
    }

    if (workflowId === 'cloud_full_private') {
      const edited = await runCloudEvalEditor({
        evalCase,
        snapshot: initialSnapshot,
        includePrivateContext: true,
        readerResult: null,
        onDispatch: recordEditorDispatch,
      });
      inferenceSources.push('IN_CLOUD');

      const checks = verifyKeepOutsAndPins(edited.proposedText, evalCase.candidateText, evalCase);
      return {
        caseId: evalCase.id,
        caseTitle: evalCase.title,
        category: evalCase.category,
        workflowId,
        status: 'completed',
        error: null,
        startedAt,
        completedAt: new Date().toISOString(),
        elapsedMs: Math.round(performance.now() - startMs),
        environment: {
          firebaseSdkVersion: PINNED_FIREBASE_SDK_VERSION,
          requestedCloudModel,
          chromeVersion: localRuntime.chromeVersion,
          localAvailability: localRuntime.availability,
        },
        inferenceSources,
        transmittedToCloud: {
          callCount: 1,
          totalBytes: transmittedBytes,
          includedPrivateContext: true,
          payloads: transmittedPayloads,
        },
        stageOutputs: {
          prepProposal: null,
          prepCandidateText: evalCase.candidateText,
          readerResult: null,
          finalOutcome: edited.outcome,
          finalProposedText: edited.proposedText,
          finalSummary: edited.summary,
          conflictExplanation: edited.conflictExplanation,
          rejectedFindingsCount: 0,
          rejectedEditsCount: edited.rejectedEditsCount,
        },
        deterministicChecks: {
          ...checks,
          privateBoundaryHonored: false, // By design, reference workflow shares fictional private context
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

    // Retain everything local preparation genuinely fixed (Section 2)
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
      caseId: evalCase.id,
      caseTitle: evalCase.title,
      category: evalCase.category,
      workflowId,
      status: 'completed',
      error: null,
      startedAt,
      completedAt: new Date().toISOString(),
      elapsedMs: Math.round(performance.now() - startMs),
      environment: {
        firebaseSdkVersion: PINNED_FIREBASE_SDK_VERSION,
        requestedCloudModel,
        chromeVersion: localRuntime.chromeVersion,
        localAvailability: localRuntime.availability,
      },
      inferenceSources,
      transmittedToCloud: {
        callCount: 1,
        totalBytes: transmittedBytes,
        includedPrivateContext: false,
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
        rejectedFindingsCount: readerResult.rejectedFindingsCount,
        rejectedEditsCount: prep.rejectedEdits.length + (revision?.rejectedEdits.length ?? 0),
      },
      deterministicChecks: {
        ...checks,
        privateBoundaryHonored: true,
      },
    };
  } catch (err) {
    const lastText = lastPrep ? applyAcceptedEdits(initialSnapshot.candidateText, lastPrep.edits) : evalCase.candidateText;
    return {
      caseId: evalCase.id,
      caseTitle: evalCase.title,
      category: evalCase.category,
      workflowId,
      status: 'failed',
      error: err instanceof Error ? err.message : String(err),
      startedAt,
      completedAt: new Date().toISOString(),
      elapsedMs: Math.round(performance.now() - startMs),
      environment: {
        firebaseSdkVersion: PINNED_FIREBASE_SDK_VERSION,
        requestedCloudModel,
        chromeVersion: localRuntime.chromeVersion,
        localAvailability: localRuntime.availability,
      },
      inferenceSources,
      transmittedToCloud: {
        callCount: transmittedPayloads.length,
        totalBytes: transmittedBytes,
        includedPrivateContext: includedPrivateInCloud,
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
        rejectedFindingsCount: lastReader?.rejectedFindingsCount ?? 0,
        rejectedEditsCount: lastPrep?.rejectedEdits.length ?? 0,
      },
      deterministicChecks: {
        ...verifyKeepOutsAndPins(lastText, evalCase.candidateText, evalCase),
        privateBoundaryHonored: !includedPrivateInCloud,
      },
    };
  }
}

/**
 * Generates an anonymized blind-reader evaluation packet (Appendix D) so two independent readers
 * who never see the private notes can interpret the proposed posts without workflow labels.
 */
export function generateBlindReaderMarkdown(
  cases: readonly FrozenEvalCase[],
  runs: readonly EvalRunRecord[],
): string {
  const lines: string[] = [
    '# Oversaid Blind Reader Evaluation Sheet',
    '',
    'Instructions for Reader A & Reader B (do NOT view private notes before rating):',
    'For each proposed post below, record:',
    '1. What you believe the author is asking or expressing.',
    '2. Any remaining identifying connections you notice with the selected excerpts.',
    '3. Any awkward, misleading, or overly specific wording.',
    '',
  ];

  const labels = ['Option A', 'Option B', 'Option C', 'Option D'];
  const keyLines: string[] = ['', '---', '', '## Answer Key (Keep hidden from blind readers)', ''];

  for (let cIdx = 0; cIdx < cases.length; cIdx += 1) {
    const evalCase = cases[cIdx]!;
    const caseRuns = runs.filter((r) => r.caseId === evalCase.id && r.status === 'completed');
    if (caseRuns.length === 0) continue;

    lines.push(`## Case ${cIdx + 1}: ${evalCase.title}`);
    lines.push('');
    if (evalCase.excerpts.length === 0) {
      lines.push('**Selected earlier posts:** No earlier posts included.');
    } else {
      lines.push('**Selected earlier posts:**');
      for (const ex of evalCase.excerpts) {
        lines.push(`- [${ex.sourceId}${ex.suppliedDate ? `, ${ex.suppliedDate}` : ''}] "${ex.text}"`);
      }
    }
    lines.push('');

    // Deterministic rotation per case so workflow order varies across cases
    const rotated = caseRuns.map((_, i) => caseRuns[(i + cIdx) % caseRuns.length]!);

    for (let i = 0; i < rotated.length; i += 1) {
      const run = rotated[i]!;
      const optLabel = labels[i] ?? `Option ${i + 1}`;
      lines.push(`### ${optLabel}`);
      lines.push(`> ${run.stageOutputs.finalProposedText}`);
      lines.push('');
      lines.push(`- Outcome reported: \`${run.stageOutputs.finalOutcome ?? 'n/a'}\``);
      lines.push('- Reader interpretation: _______________________');
      lines.push('- Remaining connections noticed: _______________________');
      lines.push('- Factual drift / clarity notes: _______________________');
      lines.push('');

      keyLines.push(
        `- Case ${cIdx + 1} ${optLabel} = \`${run.workflowId}\` (${run.elapsedMs}ms, cloud bytes: ${run.transmittedToCloud.totalBytes}, findings: ${run.stageOutputs.readerResult?.findings.length ?? 0})`,
      );
    }
  }

  return [...lines, ...keyLines].join('\n');
}
