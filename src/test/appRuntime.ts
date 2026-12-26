import { vi } from 'vitest';
import { getCloudRuntimeStatus } from '../ai/cloudConfig';
import { checkLocalRuntimeStatus, type runApprovedCloudReview, type runLocalPrivateEdit } from '../ai/hybridService';
import type { CloudReviewResult, LocalProposal } from '../domain/types';

export type LocalParams = Parameters<typeof runLocalPrivateEdit>[0];
export type CloudParams = Parameters<typeof runApprovedCloudReview>[0];

/** Both models are ready. The test file itself has to mock both modules. */
export function mockReadyRuntimes() {
  vi.mocked(checkLocalRuntimeStatus).mockResolvedValue({
    availability: 'available', downloadProgress: 1, detail: '', browserUserAgent: '', chromeVersion: null,
  });
  vi.mocked(getCloudRuntimeStatus).mockReturnValue({ configured: true, billingTier: 'free', detail: '' });
}

/** An on-device result that changes nothing, unless `over` says otherwise. */
export function localProposal(params: LocalParams, over: Partial<LocalProposal> = {}): LocalProposal {
  return {
    proposalId: `prop_${params.requestId}`, requestId: params.requestId, sessionGeneration: params.sessionGeneration,
    origin: params.origin, linkedCloudReviewId: params.cloudReview?.reviewId ?? null, snapshot: params.snapshot,
    privateContextRevision: params.privateContextRevision, inferenceSource: 'ON_DEVICE', observedModel: 'Gemini Nano',
    outcome: 'no_change', intendedPointReadback: '', edits: [],
    rejectedEdits: [], summary: { removed: [], newlyStated: [], stillInferable: [] }, conflictExplanation: null,
    findingAssessments: [], elapsedMs: 1, reviewTopics: [], ...over,
  };
}

/** A cloud review that arrives after its request was sent. */
export function cloudReading(params: CloudParams, over: Partial<CloudReviewResult> = {}): CloudReviewResult {
  params.onDispatch?.();
  return {
    reviewId: `rev_${params.requestId}`, requestId: params.requestId, sessionGeneration: params.sessionGeneration,
    snapshot: params.snapshot, inferenceSource: 'IN_CLOUD', requestedModel: 'test', observedModel: 'test',
    attributes: [{ topic: 'location', level: 'low' }], findings: [],
    completedAt: '', ...over,
  };
}
