import { describe, expect, it } from 'vitest';
import {
  createInitialWorkspaceState,
  getCurrentPublicSnapshot,
  getVisibleProposalText,
  isCloudReviewStale,
  workspaceReducer,
} from '../reducer';
import { FICTIONAL_EXAMPLES } from '../examples';
import { FROZEN_EVAL_CASES } from '../../eval/cases';
import type { CloudReviewResult, LocalProposal } from '../types';

function makeProposal(overrides: Partial<LocalProposal> = {}): LocalProposal {
  return {
    proposalId: 'prop_1',
    requestId: 'local_1',
    sessionGeneration: 1,
    origin: 'local_preparation',
    linkedCloudReviewId: null,
    snapshot: {
      snapshotId: 'snap_test',
      candidateVersion: 2,
      candidateText: 'During my Sunday shift, my manager asked me to sign.',
      excerpts: [],
    },
    privateContextRevision: 1,
    inferenceSource: 'ON_DEVICE',
    observedModel: 'Gemini Nano',
    coverageLabel: 'No earlier posts included.',
    outcome: 'proposed_change',
    intendedPointReadback: 'Push back on a manager request.',
    clarificationQuestion: null,
    edits: [
      {
        id: 'e1',
        originalText: 'During my Sunday shift, my manager',
        replacementText: 'My manager',
        rationale: 'Remove sole Sunday shift clue.',
        category: 'remove_clue',
        start: 0,
        end: 'During my Sunday shift, my manager'.length,
        accepted: true,
      },
    ],
    rejectedEdits: [],
    summary: {
      removed: ['Sunday shift detail'],
      newlyStated: [],
      stillInferable: [],
    },
    conflictExplanation: null,
    findingAssessments: [],
    localObservations: [],
    completedAt: new Date().toISOString(),
    elapsedMs: 120,
    ...overrides,
  };
}

function makeCloudReview(overrides: Partial<CloudReviewResult> = {}): CloudReviewResult {
  return {
    reviewId: 'cloud_rev_1',
    requestId: 'cloud_1',
    sessionGeneration: 1,
    snapshot: {
      snapshotId: 'snap_test',
      candidateVersion: 2,
      candidateText: 'During my Sunday shift, my manager asked me to sign.',
      excerpts: [],
    },
    inferenceSource: 'IN_CLOUD',
    requestedModel: 'gemini-3.8-flash',
    observedModel: 'gemini-3.8-flash',
    coverageLabel: 'No earlier posts included.',
    findings: [],
    rejectedFindingsCount: 0,
    rejectedReasons: [],
    completedAt: new Date().toISOString(),
    elapsedMs: 310,
    ...overrides,
  };
}

describe('Appendix C State & Boundary Transitions', () => {
  it('includes newly added earlier posts by default so writers exclude rather than opt in', () => {
    let state = createInitialWorkspaceState(1);
    state = workspaceReducer(state, { type: 'ADD_EXCERPT', text: 'Earlier post' });
    expect(state.excerpts).toHaveLength(1);
    expect(state.excerpts[0]!.selected).toBe(true);
    expect(state.excerpts[0]!.sourceId).toBe('E1');
  });

  it('discards stale local proposal when private note, purpose, keep-out, or pin changes mid-flight', () => {
    let state = createInitialWorkspaceState(1);
    state = workspaceReducer(state, {
      type: 'SET_CANDIDATE_TEXT',
      text: 'During my Sunday shift, my manager asked me to sign.',
    });
    const snap = getCurrentPublicSnapshot(state);
    const privRevBefore = state.privateContextRevision;

    state = workspaceReducer(state, {
      type: 'START_LOCAL_JOB',
      requestId: 'local_1',
      snapshot: snap,
      startedAt: '2026-11-25T10:00:00Z',
    });

    // User edits private note mid-flight -> privateContextRevision bumps and active local job invalidates
    state = workspaceReducer(state, {
      type: 'SET_PRIVATE_NOTE',
      text: 'Keep out: family finances.',
    });
    expect(state.privateContextRevision).toBe(privRevBefore + 1);
    expect(state.activeLocalJob).toBeNull();

    // Late completion from old revision MUST be discarded
    state = workspaceReducer(state, {
      type: 'COMPLETE_LOCAL_JOB',
      proposal: makeProposal({
        requestId: 'local_1',
        snapshot: snap,
        privateContextRevision: privRevBefore,
      }),
    });
    expect(state.pendingProposal).toBeNull();
  });

  it('attaches cloud review only to its dispatched snapshot and marks stale when candidate changes mid-flight', () => {
    let state = createInitialWorkspaceState(1);
    state = workspaceReducer(state, {
      type: 'SET_CANDIDATE_TEXT',
      text: 'During my Sunday shift, my manager asked me to sign.',
    });
    const dispatchedSnap = getCurrentPublicSnapshot(state);

    state = workspaceReducer(state, {
      type: 'START_CLOUD_JOB',
      requestId: 'cloud_1',
      snapshot: dispatchedSnap,
      startedAt: '2026-11-25T10:00:00Z',
      commitPendingProposal: false,
    });
    state = workspaceReducer(state, {
      type: 'DISPATCH_CLOUD_REQUEST',
      requestId: 'cloud_1',
      receiptId: 'rcpt_1',
      requestedModel: 'gemini-3.8-flash',
      dispatchedAt: '2026-11-25T10:00:00Z',
    });

    // Double-click / second cloud dispatch MUST be blocked while activeCloudJob is running
    const beforeDoubleClickReceipts = state.receipts.length;
    state = workspaceReducer(state, {
      type: 'START_CLOUD_JOB',
      requestId: 'cloud_2',
      snapshot: dispatchedSnap,
      startedAt: '2026-11-25T10:00:01Z',
      commitPendingProposal: false,
    });
    state = workspaceReducer(state, {
      type: 'DISPATCH_CLOUD_REQUEST',
      requestId: 'cloud_2',
      receiptId: 'rcpt_2',
      requestedModel: 'gemini-3.8-flash',
      dispatchedAt: '2026-11-25T10:00:01Z',
    });
    expect(state.receipts).toHaveLength(beforeDoubleClickReceipts);

    // User edits draft while cloud request is in flight
    state = workspaceReducer(state, {
      type: 'SET_CANDIDATE_TEXT',
      text: 'My manager asked me to confirm a check in writing.',
    });

    // Cloud response arrives for the OLD immutable snapshot
    state = workspaceReducer(state, {
      type: 'COMPLETE_CLOUD_JOB',
      receiptId: 'rcpt_1',
      review: makeCloudReview({ requestId: 'cloud_1', snapshot: dispatchedSnap }),
    });

    expect(state.cloudReview?.snapshot.snapshotId).toBe(dispatchedSnap.snapshotId);
    expect(state.cloudReview?.snapshot.candidateVersion).toBe(dispatchedSnap.candidateVersion);
    expect(isCloudReviewStale(state)).toBe(true);
    expect(state.receipts[0]!.status).toBe('received');
  });

  it('advances sessionGeneration on Clear and discards late local and cloud results so cleared text never returns', () => {
    let state = createInitialWorkspaceState(1);
    state = workspaceReducer(state, {
      type: 'SET_CANDIDATE_TEXT',
      text: 'Sensitive draft text',
    });
    const snap = getCurrentPublicSnapshot(state);

    state = workspaceReducer(state, {
      type: 'START_LOCAL_JOB',
      requestId: 'local_1',
      snapshot: snap,
      startedAt: '2026-11-25T10:00:00Z',
    });
    state = workspaceReducer(state, {
      type: 'START_CLOUD_JOB',
      requestId: 'cloud_1',
      snapshot: snap,
      startedAt: '2026-11-25T10:00:00Z',
      commitPendingProposal: false,
    });
    state = workspaceReducer(state, {
      type: 'DISPATCH_CLOUD_REQUEST',
      requestId: 'cloud_1',
      receiptId: 'rcpt_1',
      requestedModel: 'gemini-3.8-flash',
      dispatchedAt: '2026-11-25T10:00:00Z',
    });

    // User clicks Clear workspace mid-generation
    state = workspaceReducer(state, { type: 'CLEAR_WORKSPACE' });
    expect(state.sessionGeneration).toBe(2);
    expect(state.candidateText).toBe('');
    expect(state.receipts).toHaveLength(0);

    // Late arrivals from generation 1 MUST be ignored completely
    state = workspaceReducer(state, {
      type: 'COMPLETE_LOCAL_JOB',
      proposal: makeProposal({ sessionGeneration: 1, requestId: 'local_1', snapshot: snap }),
    });
    state = workspaceReducer(state, {
      type: 'COMPLETE_CLOUD_JOB',
      receiptId: 'rcpt_1',
      review: makeCloudReview({ sessionGeneration: 1, requestId: 'cloud_1', snapshot: snap }),
    });

    expect(state.candidateText).toBe('');
    expect(state.pendingProposal).toBeNull();
    expect(state.cloudReview).toBeNull();
  });

  it('commits exact visible preview on Copy (respecting partial edit toggles) and supports Undo', () => {
    let state = createInitialWorkspaceState(1);
    state = workspaceReducer(state, {
      type: 'SET_CANDIDATE_TEXT',
      text: 'During my Sunday shift, my manager asked me to sign.',
    });
    const snap = getCurrentPublicSnapshot(state);

    state = workspaceReducer(state, {
      type: 'START_LOCAL_JOB',
      requestId: 'local_1',
      snapshot: snap,
      startedAt: '2026-11-25T10:00:00Z',
    });
    state = workspaceReducer(state, {
      type: 'COMPLETE_LOCAL_JOB',
      proposal: makeProposal({ snapshot: snap }),
    });

    expect(getVisibleProposalText(state)).toBe('My manager asked me to sign.');

    // Toggle edit off -> preview reverts to original
    state = workspaceReducer(state, { type: 'TOGGLE_PROPOSAL_EDIT', editId: 'e1' });
    expect(getVisibleProposalText(state)).toBe(
      'During my Sunday shift, my manager asked me to sign.',
    );

    // Toggle edit back on -> Copy commits exact visible preview
    state = workspaceReducer(state, { type: 'TOGGLE_PROPOSAL_EDIT', editId: 'e1' });
    state = workspaceReducer(state, { type: 'MARK_COPIED', timestamp: '2026-11-25T10:01:00Z' });
    expect(state.candidateText).toBe('My manager asked me to sign.');
    expect(state.pendingProposal).toBeNull();
    expect(state.lastCopiedVersion).toBe(state.candidateVersion);

    // Undo restores preceding committed candidate
    state = workspaceReducer(state, { type: 'UNDO_CANDIDATE' });
    expect(state.candidateText).toBe('During my Sunday shift, my manager asked me to sign.');
  });

  it('preserves draft and records failed/unknown status on cloud error with retryable snapshot', () => {
    let state = createInitialWorkspaceState(1);
    state = workspaceReducer(state, { type: 'SET_CANDIDATE_TEXT', text: 'Draft stays intact.' });
    const snap = getCurrentPublicSnapshot(state);

    state = workspaceReducer(state, {
      type: 'START_CLOUD_JOB',
      requestId: 'cloud_fail',
      snapshot: snap,
      startedAt: '2026-11-25T10:00:00Z',
      commitPendingProposal: false,
    });
    state = workspaceReducer(state, {
      type: 'DISPATCH_CLOUD_REQUEST',
      requestId: 'cloud_fail',
      receiptId: 'rcpt_fail',
      requestedModel: 'gemini-3.8-flash',
      dispatchedAt: '2026-11-25T10:00:00Z',
    });
    state = workspaceReducer(state, {
      type: 'FAIL_CLOUD_JOB',
      requestId: 'cloud_fail',
      receiptId: 'rcpt_fail',
      sessionGeneration: 1,
      error: 'Network timeout',
      outcomeStatus: 'unknown',
      completedAt: '2026-11-25T10:00:15Z',
    });

    expect(state.candidateText).toBe('Draft stays intact.');
    expect(state.cloudStatus).toBe('failed');
    expect(state.cloudReview).toBeNull();
    expect(state.receipts[0]!.status).toBe('unknown');
    expect(state.lastRetryableCloudSnapshot?.snapshotId).toBe(snap.snapshotId);
  });

  it('keeps the 8 frozen evaluation cases strictly separate from the UI demo examples', () => {
    expect(FROZEN_EVAL_CASES).toHaveLength(8);
    expect(FICTIONAL_EXAMPLES).toHaveLength(3);

    const demoTexts = new Set<string>(FICTIONAL_EXAMPLES.map((e) => e.candidateText));
    for (const c of FROZEN_EVAL_CASES) {
      expect(demoTexts.has(c.candidateText)).toBe(false);
    }

    const categories = new Set(FROZEN_EVAL_CASES.map((c) => c.category));
    expect(categories).toEqual(
      new Set([
        'historical_link',
        'missing_distinction',
        'uncertainty',
        'emotional_support',
        'no_edit_control',
        'essential_conflict',
        'third_party_disclosure',
        'misleading_or_stale_history',
      ]),
    );
  });
});
