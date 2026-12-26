import { describe, expect, it } from 'vitest';
import {
  createInitialWorkspaceState,
  getCurrentPublicSnapshot,
  getVisibleProposalText,
  isCloudReviewStale,
  workspaceReducer,
} from '../reducer';
import { buildPublicSnapshot, fitSendBudget } from '../boundary';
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
    outcome: 'proposed_change',
    intendedPointReadback: 'Push back on a manager request.',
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
    findings: [],
    completedAt: new Date().toISOString(),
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

  it.each([
    { type: 'SET_PRIVATE_NOTE', text: 'Keep out: family finances.' }, { type: 'SET_INTENDED_POINT', text: 'Ask for advice.' },
    { type: 'ADD_KEEP_OUT', phrase: 'family' }, { type: 'REMOVE_KEEP_OUT', phrase: 'mortgage' },
    { type: 'ADD_PIN', start: 0, end: 6 }, { type: 'REMOVE_PIN', pinId: 'pin' },
  ] as const)('discards an on-device result that started before $type', (change) => {
    let state = createInitialWorkspaceState(1);
    state = workspaceReducer(state, {
      type: 'SET_CANDIDATE_TEXT',
      text: 'During my Sunday shift, my manager asked me to sign.',
    });
    state = { ...state, explicitKeepOuts: ['mortgage'], pins: [{ id: 'pin', text: 'manager', start: 27, end: 34 }] };
    const snap = getCurrentPublicSnapshot(state);
    const privRevBefore = state.privateContextRevision;

    state = workspaceReducer(state, {
      type: 'START_LOCAL_JOB',
      requestId: 'local_1',
      snapshot: snap,
    });

    state = workspaceReducer(state, change);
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

  it('judges a review by the size limit it was sent with', () => {
    const review = (maxChars?: number) => {
      let state = createInitialWorkspaceState(1);
      state = workspaceReducer(state, { type: 'SET_CANDIDATE_TEXT', text: 'A quiet question.' });
      state = workspaceReducer(state, { type: 'BULK_ADD_EXCERPTS',
        items: Array.from({ length: 6 }, (_, i) => ({ text: `Post ${i} ${'soup '.repeat(100)}`, suppliedDate: '', selected: true })) });
      const { fitted } = fitSendBudget(state.excerpts, maxChars);
      const snapshot = buildPublicSnapshot(state.candidateVersion, state.candidateText, fitted);
      state = workspaceReducer(state, { type: 'START_CLOUD_JOB', requestId: 'cloud_1', snapshot, maxChars });
      state = workspaceReducer(state, { type: 'COMPLETE_CLOUD_JOB', receiptId: 'r1', review: makeCloudReview({ snapshot }) });
      return { state, sent: snapshot.excerpts.length };
    };
    const small = review(2_000);
    expect(small.sent).toBeLessThan(6);
    expect(isCloudReviewStale(small.state)).toBe(false);
    expect(isCloudReviewStale(workspaceReducer(small.state, { type: 'SET_CANDIDATE_TEXT', text: 'A louder question.' }))).toBe(true);
    const sentPost = small.state.cloudReview!.snapshot.excerpts[0]!.sourceId;
    const id = small.state.excerpts.find((e) => e.sourceId === sentPost)!.id;
    expect(isCloudReviewStale(workspaceReducer(small.state, { type: 'UPDATE_EXCERPT', id, patch: { text: 'Edited.' } }))).toBe(true);

    // With room for everything, a post added later still makes the review stale.
    const whole = review();
    expect(whole.sent).toBe(6);
    expect(isCloudReviewStale(whole.state)).toBe(false);
    expect(isCloudReviewStale(workspaceReducer(whole.state, { type: 'ADD_EXCERPT', text: 'New post' }))).toBe(true);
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
    });
    state = workspaceReducer(state, {
      type: 'START_CLOUD_JOB',
      requestId: 'cloud_1',
      snapshot: snap,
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
    state = workspaceReducer(state, { type: 'MARK_COPIED', timestamp: '2026-11-25T10:01:00Z', copiedText: getVisibleProposalText(state) });
    expect(state.candidateText).toBe('My manager asked me to sign.');
    expect(state.pendingProposal).toBeNull();

    // Undo restores preceding committed candidate
    state = workspaceReducer(state, { type: 'UNDO_CANDIDATE' });
    expect(state.candidateText).toBe('During my Sunday shift, my manager asked me to sign.');
  });

  it('pins the words without the spaces around them', () => {
    const text = 'Ask my sister first.';
    let s = workspaceReducer(createInitialWorkspaceState(), { type: 'SET_CANDIDATE_TEXT', text });
    s = workspaceReducer(s, { type: 'ADD_PIN', start: 3, end: 14 });
    expect(s.pins[0]).toMatchObject({ text: 'my sister', start: 4, end: 13 });
    // The same words picked again with a different margin are the same pin.
    expect(workspaceReducer(s, { type: 'ADD_PIN', start: 4, end: 13 })).toBe(s);
    expect(workspaceReducer(s, { type: 'ADD_PIN', start: 3, end: 4 })).toBe(s);
  });

  it('gives a pin back when Undo restores the words it held, but not one the writer removed', () => {
    const text = 'Ask my sister first, then my boss.';
    let s = workspaceReducer(createInitialWorkspaceState(), { type: 'SET_CANDIDATE_TEXT', text });
    s = workspaceReducer(s, { type: 'ADD_PIN', start: 4, end: 13 });
    s = workspaceReducer(s, { type: 'ADD_PIN', start: 26, end: 33 });
    const [sister, boss] = s.pins;
    s = workspaceReducer(s, { type: 'SET_CANDIDATE_TEXT', text: 'Ask her first, then my boss.' });
    expect(s.pins.map((p) => p.id)).toEqual([boss!.id]);
    s = workspaceReducer(s, { type: 'REMOVE_PIN', pinId: boss!.id });
    s = workspaceReducer(s, { type: 'UNDO_CANDIDATE' });
    expect(s.candidateText).toBe(text);
    expect(s.pins).toEqual([sister]);

    // Words pinned again before Undo are not pinned twice.
    s = workspaceReducer(s, { type: 'SET_CANDIDATE_TEXT', text: 'Ask her first.' });
    s = workspaceReducer(s, { type: 'SET_CANDIDATE_TEXT', text: 'Ask my sister again.' });
    s = workspaceReducer(s, { type: 'ADD_PIN', start: 4, end: 13 });
    s = workspaceReducer(s, { type: 'UNDO_CANDIDATE' });
    s = workspaceReducer(s, { type: 'UNDO_CANDIDATE' });
    expect(s.pins).toEqual([sister]);
  });

  it('preserves draft and records failed/unknown status on cloud error with retryable snapshot', () => {
    let state = createInitialWorkspaceState(1);
    state = workspaceReducer(state, { type: 'SET_CANDIDATE_TEXT', text: 'Draft stays intact.' });
    const snap = getCurrentPublicSnapshot(state);

    state = workspaceReducer(state, {
      type: 'START_CLOUD_JOB',
      requestId: 'cloud_fail',
      snapshot: snap,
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
    // The type allows eight categories, so eight different ones means each is covered.
    expect(new Set(FROZEN_EVAL_CASES.map((c) => c.category)).size).toBe(8);
  });
});
