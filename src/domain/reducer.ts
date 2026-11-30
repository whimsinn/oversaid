import {
  buildPublicSnapshot,
  fitSendBudget,
  getPayloadByteLength,
  buildCloudReviewPayload,
  snapshotsEqual,
} from './boundary';
import { applyAcceptedEdits, reconcilePinsAfterTextChange } from './validation';
import {
  LIMITS,
  summarizeReviewRatings,
  type ActiveJob,
  type CloudReviewResult,
  type ExactPin,
  type Excerpt,
  type LocalProposal,
  type PublicSnapshot,
  type ReviewTopic,
  type SessionReceipt,
  type WorkspaceState,
} from './types';

export interface ExamplePreset {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly badge: string;
  readonly candidateText: string;
  readonly privateNote: string;
  readonly intendedPoint: string;
  readonly explicitKeepOuts: readonly string[];
  readonly excerpts: ReadonlyArray<{
    readonly localLabel: string;
    readonly text: string;
    readonly suppliedDate: string;
    readonly selected: boolean;
  }>;
}

export function createInitialWorkspaceState(sessionGeneration = 1): WorkspaceState {
  return {
    sessionGeneration,
    exampleTag: null,
    reviewTopics: [],
    candidateVersion: 1,
    candidateText: '',
    candidateHistory: [],
    privateContextRevision: 1,
    privateNote: '',
    intendedPoint: '',
    explicitKeepOuts: [],
    pins: [],
    excerpts: [],
    nextExcerptNumber: 1,
    localStatus: 'idle',
    localError: null,
    activeLocalJob: null,
    pendingProposal: null,
    cloudStatus: 'idle',
    cloudError: null,
    activeCloudJob: null,
    cloudReview: null,
    previousCloudReview: null,
    lastRetryableCloudSnapshot: null,
    receipts: [],
    lastCopiedAt: null,
    lastCopiedVersion: null,
  };
}

export type WorkspaceAction =
  | { type: 'APPROVE_REVIEW_TOPICS'; topics: readonly ReviewTopic[] }
  | { type: 'SET_CANDIDATE_TEXT'; text: string }
  | { type: 'SET_PRIVATE_NOTE'; text: string }
  | { type: 'SET_INTENDED_POINT'; text: string }
  | { type: 'ADD_KEEP_OUT'; phrase: string }
  | { type: 'REMOVE_KEEP_OUT'; phrase: string }
  | { type: 'ADD_PIN'; start: number; end: number }
  | { type: 'REMOVE_PIN'; pinId: string }
  | {
      type: 'ADD_EXCERPT';
      localLabel?: string;
      text?: string;
      suppliedDate?: string;
      /** Defaults to true: every earlier post is reviewed unless the writer leaves it out. */
      selected?: boolean;
    }
  | {
      type: 'BULK_ADD_EXCERPTS';
      items: ReadonlyArray<{
        localLabel?: string;
        text: string;
        suppliedDate?: string;
        selected?: boolean;
      }>;
    }
  | {
      type: 'UPDATE_EXCERPT';
      id: string;
      patch: Partial<Pick<Excerpt, 'localLabel' | 'text' | 'suppliedDate' | 'selected'>>;
    }
  | {
      type: 'SET_EXCERPTS_SELECTED';
      ids: readonly string[];
      selected: boolean;
    }
  | { type: 'REMOVE_EXCERPT'; id: string }
  | { type: 'REPLACE_EXCERPTS'; excerpts: readonly Excerpt[] }
  | { type: 'TOGGLE_PROPOSAL_EDIT'; editId: string }
  | { type: 'UPDATE_PROPOSAL_EDIT'; editId: string; replacementText: string }
  | { type: 'ACCEPT_PROPOSAL' }
  | { type: 'DISMISS_PROPOSAL' }
  | { type: 'MARK_COPIED'; timestamp: string; copiedText?: string }
  | { type: 'UNDO_CANDIDATE' }
  | {
      type: 'START_LOCAL_JOB';
      requestId: string;
      snapshot: PublicSnapshot;
      startedAt: string;
    }
  | {
      type: 'COMPLETE_LOCAL_JOB';
      proposal: LocalProposal;
    }
  | {
      type: 'FAIL_LOCAL_JOB';
      requestId: string;
      sessionGeneration: number;
      error: string;
    }
  | {
      type: 'CANCEL_LOCAL_JOB';
      requestId: string;
      sessionGeneration: number;
    }
  | {
      type: 'START_CLOUD_JOB';
      requestId: string;
      snapshot: PublicSnapshot;
      startedAt: string;
      /** When user approves a pending proposal directly for cloud review, commit it atomically. */
      commitPendingProposal: boolean;
      /** Scripted rehearsal of a fictional example: nothing leaves the device, so no receipt is recorded. */
      rehearsal?: boolean;
    }
  | {
      type: 'DISPATCH_CLOUD_REQUEST';
      scope?: string;
      requestId: string;
      receiptId: string;
      requestedModel: string;
      dispatchedAt: string;
    }
  | {
      type: 'COMPLETE_CLOUD_JOB';
      receiptId: string;
      review: CloudReviewResult;
    }
  | {
      type: 'STOP_CLOUD_JOB';
      requestId: string;
      receiptId: string;
      completedAt: string;
    }
  | {
      type: 'FAIL_CLOUD_JOB';
      requestId: string;
      receiptId: string;
      sessionGeneration: number;
      error: string;
      outcomeStatus: 'failed' | 'unknown';
      completedAt: string;
    }
  | { type: 'LOAD_EXAMPLE'; example: ExamplePreset }
  | { type: 'NEW_DRAFT'; excerpts: readonly Excerpt[] }
  | { type: 'CLEAR_WORKSPACE' };

export function getCurrentPublicSnapshot(state: WorkspaceState): PublicSnapshot {
  return buildPublicSnapshot(state.candidateVersion, state.candidateText, state.excerpts, state.reviewTopics);
}

/**
 * Returns the exact visible proposed post when a fresh pending proposal exists,
 * otherwise returns the committed candidate text.
 */
export function getVisibleProposalText(state: WorkspaceState): string {
  if (!state.pendingProposal) {
    return state.candidateText;
  }
  return applyAcceptedEdits(
    state.pendingProposal.snapshot.candidateText,
    state.pendingProposal.edits,
  );
}

export function isCloudReviewStale(state: WorkspaceState): boolean {
  if (!state.cloudReview) return false;
  const reviewSnap = state.cloudReview.snapshot;
  if (
    state.candidateText !== reviewSnap.candidateText ||
    state.candidateVersion !== reviewSnap.candidateVersion
  ) {
    return true;
  }
  const reviewedTopics = reviewSnap.reviewTopics ?? [];
  if (
    reviewedTopics.length !== state.reviewTopics.length ||
    reviewedTopics.some((t, i) => t !== state.reviewTopics[i])
  ) {
    return true;
  }
  // If any earlier post that was actually sent to the cloud has since been edited, removed, or left out, mark stale.
  const liveBySource = new Map(state.excerpts.map((e) => [e.sourceId, e]));
  for (const sent of reviewSnap.excerpts) {
    const live = liveBySource.get(sent.sourceId);
    if (!live || !live.selected || live.text !== sent.text || live.suppliedDate.trim() !== (sent.suppliedDate ?? '')) {
      return true;
    }
  }
  // Reviews read the whole archive by default. When it fits one send, a newly added or re-included
  // post the reader has not seen also makes the review stale. Send order does not matter.
  const { fitted, overflow } = fitSendBudget(state.excerpts);
  if (overflow.length === 0) {
    const sentIds = new Set(reviewSnap.excerpts.map((e) => e.sourceId));
    return fitted.some((e) => !sentIds.has(e.sourceId));
  }
  return false;
}

export function hasPendingProposalTextChanges(state: WorkspaceState): boolean {
  if (!state.pendingProposal) return false;
  return getVisibleProposalText(state) !== state.candidateText;
}

function invalidateLocalProposals(state: WorkspaceState, clearTopics = false): Partial<WorkspaceState> {
  return {
    ...(clearTopics ? { reviewTopics: [] } : {}),
    pendingProposal: null,
    activeLocalJob: null,
    localStatus: state.localStatus === 'running' ? 'idle' : state.localStatus,
    localError: null,
  };
}

function commitCandidateText(
  state: WorkspaceState,
  nextText: string,
): Pick<
  WorkspaceState,
  | 'candidateText'
  | 'candidateVersion'
  | 'candidateHistory'
  | 'pins'
  | 'pendingProposal'
  | 'activeLocalJob'
  | 'localStatus'
  | 'localError'
> {
  if (nextText === state.candidateText) {
    return {
      candidateText: state.candidateText,
      candidateVersion: state.candidateVersion,
      candidateHistory: state.candidateHistory,
      pins: state.pins,
      pendingProposal: null,
      activeLocalJob: null,
      localStatus: state.localStatus === 'running' ? 'idle' : state.localStatus,
      localError: null,
    };
  }

  return {
    candidateHistory: [
      ...state.candidateHistory,
      { version: state.candidateVersion, text: state.candidateText },
    ],
    candidateVersion: state.candidateVersion + 1,
    candidateText: nextText,
    pins: reconcilePinsAfterTextChange(nextText, state.pins),
    pendingProposal: null,
    activeLocalJob: null,
    localStatus: state.localStatus === 'running' ? 'idle' : state.localStatus,
    localError: null,
  };
}

export function workspaceReducer(state: WorkspaceState, action: WorkspaceAction): WorkspaceState {
  switch (action.type) {
    case 'APPROVE_REVIEW_TOPICS':
      return { ...state, reviewTopics: action.topics };

    case 'SET_CANDIDATE_TEXT': {
      if (action.text === state.candidateText) return state;
      return {
        ...state,
        ...commitCandidateText(state, action.text),
      };
    }

    case 'SET_PRIVATE_NOTE': {
      if (action.text === state.privateNote) return state;
      return {
        ...state,
        privateNote: action.text,
        privateContextRevision: state.privateContextRevision + 1,
        ...invalidateLocalProposals(state, true),
      };
    }

    case 'SET_INTENDED_POINT': {
      if (action.text === state.intendedPoint) return state;
      return {
        ...state,
        intendedPoint: action.text,
        privateContextRevision: state.privateContextRevision + 1,
        ...invalidateLocalProposals(state),
      };
    }

    case 'ADD_KEEP_OUT': {
      const cleaned = action.phrase.trim();
      if (cleaned.length < 2) return state;
      if (state.explicitKeepOuts.some((k) => k.toLowerCase() === cleaned.toLowerCase())) {
        return state;
      }
      return {
        ...state,
        explicitKeepOuts: [...state.explicitKeepOuts, cleaned],
        privateContextRevision: state.privateContextRevision + 1,
        ...invalidateLocalProposals(state, true),
      };
    }

    case 'REMOVE_KEEP_OUT': {
      const next = state.explicitKeepOuts.filter((k) => k !== action.phrase);
      if (next.length === state.explicitKeepOuts.length) return state;
      return {
        ...state,
        explicitKeepOuts: next,
        privateContextRevision: state.privateContextRevision + 1,
        ...invalidateLocalProposals(state, true),
      };
    }

    case 'ADD_PIN': {
      const start = Math.max(0, Math.min(action.start, state.candidateText.length));
      const end = Math.max(start, Math.min(action.end, state.candidateText.length));
      const selectedText = state.candidateText.slice(start, end);
      if (selectedText.trim().length === 0) return state;
      if (state.pins.some((p) => p.text === selectedText && p.start === start && p.end === end)) {
        return state;
      }
      const pin: ExactPin = {
        id: `pin_${state.candidateVersion}_${start}_${end}_${Date.now()}`,
        text: selectedText,
        start,
        end,
      };
      return {
        ...state,
        pins: [...state.pins, pin],
        privateContextRevision: state.privateContextRevision + 1,
        ...invalidateLocalProposals(state),
      };
    }

    case 'REMOVE_PIN': {
      const nextPins = state.pins.filter((p) => p.id !== action.pinId);
      if (nextPins.length === state.pins.length) return state;
      return {
        ...state,
        pins: nextPins,
        privateContextRevision: state.privateContextRevision + 1,
        ...invalidateLocalProposals(state),
      };
    }

    case 'ADD_EXCERPT': {
      if (state.excerpts.length >= LIMITS.MAX_LIBRARY_EXCERPTS) return state;
      const num = state.nextExcerptNumber;
      const newExcerpt: Excerpt = {
        id: `ex_${num}_${Date.now()}`,
        sourceId: `E${num}`,
        localLabel: action.localLabel ?? `Earlier post ${num}`,
        text: action.text ?? '',
        suppliedDate: action.suppliedDate ?? '',
        selected: action.selected ?? true,
      };
      return {
        ...state,
        excerpts: [...state.excerpts, newExcerpt],
        nextExcerptNumber: num + 1,
        ...invalidateLocalProposals(state),
      };
    }

    case 'BULK_ADD_EXCERPTS': {
      const remaining = LIMITS.MAX_LIBRARY_EXCERPTS - state.excerpts.length;
      if (remaining <= 0 || action.items.length === 0) return state;
      const seen = new Set(
        state.excerpts.map((e) => e.text.trim().toLowerCase().replace(/\s+/g, ' ')),
      );
      const added: Excerpt[] = [];
      let nextNum = state.nextExcerptNumber;
      const stamp = Date.now();
      for (const item of action.items) {
        if (added.length >= remaining) break;
        const text = item.text.trim().slice(0, LIMITS.MAX_EXCERPT_CHARS);
        if (!text) continue;
        const key = text.toLowerCase().replace(/\s+/g, ' ');
        if (seen.has(key)) continue;
        seen.add(key);
        added.push({
          id: `ex_${nextNum}_${stamp}_${added.length}`,
          sourceId: `E${nextNum}`,
          localLabel: item.localLabel?.trim() || `Earlier post ${nextNum}`,
          text,
          suppliedDate: item.suppliedDate?.trim() ?? '',
          selected: item.selected ?? true,
        });
        nextNum += 1;
      }
      if (added.length === 0) return state;
      return {
        ...state,
        excerpts: [...state.excerpts, ...added],
        nextExcerptNumber: nextNum,
        ...invalidateLocalProposals(state),
      };
    }

    case 'UPDATE_EXCERPT': {
      let changedPublic = false;
      const nextExcerpts = state.excerpts.map((ex) => {
        if (ex.id !== action.id) return ex;
        const updated: Excerpt = {
          ...ex,
          ...action.patch,
        };
        if (
          updated.text !== ex.text ||
          updated.suppliedDate !== ex.suppliedDate ||
          updated.selected !== ex.selected
        ) {
          changedPublic = true;
        }
        return updated;
      });
      return {
        ...state,
        excerpts: nextExcerpts,
        ...(changedPublic ? invalidateLocalProposals(state) : {}),
      };
    }

    case 'SET_EXCERPTS_SELECTED': {
      const targetIds = new Set(action.ids);
      let changed = false;
      const nextExcerpts = state.excerpts.map((ex) => {
        if (!targetIds.has(ex.id) || ex.selected === action.selected) return ex;
        changed = true;
        return { ...ex, selected: action.selected };
      });
      if (!changed) return state;
      return {
        ...state,
        excerpts: nextExcerpts,
        ...invalidateLocalProposals(state),
      };
    }

    case 'REMOVE_EXCERPT': {
      const nextExcerpts = state.excerpts.filter((ex) => ex.id !== action.id);
      if (nextExcerpts.length === state.excerpts.length) return state;
      return {
        ...state,
        excerpts: nextExcerpts,
        ...invalidateLocalProposals(state),
      };
    }

    case 'REPLACE_EXCERPTS': {
      const normalized = action.excerpts.slice(0, LIMITS.MAX_LIBRARY_EXCERPTS).map((ex, idx) => ({
        ...ex,
        sourceId: `E${idx + 1}`,
      }));
      return {
        ...state,
        excerpts: normalized,
        nextExcerptNumber: normalized.length + 1,
        ...invalidateLocalProposals(state),
      };
    }

    case 'TOGGLE_PROPOSAL_EDIT': {
      if (!state.pendingProposal) return state;
      const nextEdits = state.pendingProposal.edits.map((edit) =>
        edit.id === action.editId ? { ...edit, accepted: !edit.accepted } : edit,
      );
      return {
        ...state,
        pendingProposal: {
          ...state.pendingProposal,
          edits: nextEdits,
        },
      };
    }

    case 'UPDATE_PROPOSAL_EDIT': {
      if (!state.pendingProposal) return state;
      const nextEdits = state.pendingProposal.edits.map((edit) => {
        if (edit.id !== action.editId) return edit;
        const suggested = edit.suggestedReplacementText ?? edit.replacementText;
        const editedByUser = action.replacementText !== suggested;
        return {
          ...edit,
          replacementText: action.replacementText,
          accepted: true,
          editedByUser,
          suggestedReplacementText: suggested,
        };
      });
      return {
        ...state,
        pendingProposal: {
          ...state.pendingProposal,
          edits: nextEdits,
        },
      };
    }

    case 'ACCEPT_PROPOSAL': {
      if (!state.pendingProposal) return state;
      const nextText = getVisibleProposalText(state);
      return {
        ...state,
        ...commitCandidateText(state, nextText),
      };
    }

    case 'DISMISS_PROPOSAL': {
      return {
        ...state,
        pendingProposal: null,
      };
    }

    case 'MARK_COPIED': {
      // Appendix C: "Accept or Copy commits that exact preview; Copy also copies it."
      // When the writer explicitly copied the "Before" (original) text, keep the draft and proposal intact.
      if (action.copiedText !== undefined && action.copiedText === state.candidateText) {
        return {
          ...state,
          lastCopiedAt: action.timestamp,
          lastCopiedVersion: state.candidateVersion,
        };
      }
      const visibleText = action.copiedText ?? getVisibleProposalText(state);
      const committed =
        state.pendingProposal && visibleText !== state.candidateText
          ? commitCandidateText(state, visibleText)
          : { pendingProposal: null };

      const nextVersion =
        'candidateVersion' in committed && typeof committed.candidateVersion === 'number'
          ? committed.candidateVersion
          : state.candidateVersion;

      return {
        ...state,
        ...committed,
        lastCopiedAt: action.timestamp,
        lastCopiedVersion: nextVersion,
      };
    }

    case 'UNDO_CANDIDATE': {
      const previous = state.candidateHistory[state.candidateHistory.length - 1];
      if (!previous) return state;
      const remaining = state.candidateHistory.slice(0, -1);
      return {
        ...state,
        candidateText: previous.text,
        candidateVersion: state.candidateVersion + 1,
        candidateHistory: remaining,
        pins: reconcilePinsAfterTextChange(previous.text, state.pins),
        ...invalidateLocalProposals(state),
      };
    }

    case 'START_LOCAL_JOB': {
      const job: ActiveJob = {
        requestId: action.requestId,
        sessionGeneration: state.sessionGeneration,
        snapshot: action.snapshot,
        privateContextRevision: state.privateContextRevision,
        startedAt: action.startedAt,
      };
      return {
        ...state,
        localStatus: 'running',
        localError: null,
        activeLocalJob: job,
      };
    }

    case 'COMPLETE_LOCAL_JOB': {
      const { proposal } = action;
      // Appendix C: reject late/stale local results if generation, requestId, public snapshot, or private context changed
      if (proposal.sessionGeneration !== state.sessionGeneration) return state;
      if (!state.activeLocalJob || state.activeLocalJob.requestId !== proposal.requestId) {
        return state;
      }
      if (proposal.privateContextRevision !== state.privateContextRevision) {
        return {
          ...state,
          activeLocalJob: null,
          localStatus: 'idle',
        };
      }
      if (proposal.origin === 'local_response_to_cloud') {
        const expectedSnap = state.cloudReview?.snapshot;
        if (
          !expectedSnap ||
          !snapshotsEqual(proposal.snapshot, expectedSnap) ||
          state.candidateText !== proposal.snapshot.candidateText ||
          state.candidateVersion !== proposal.snapshot.candidateVersion
        ) {
          return {
            ...state,
            activeLocalJob: null,
            localStatus: 'idle',
          };
        }
      } else {
        const currentSnapshot = getCurrentPublicSnapshot(state);
        if (!snapshotsEqual(proposal.snapshot, currentSnapshot)) {
          return {
            ...state,
            activeLocalJob: null,
            localStatus: 'idle',
          };
        }
      }

      return {
        ...state,
        activeLocalJob: null,
        localStatus: 'completed',
        localError: null,
        pendingProposal: proposal,
        reviewTopics:
          proposal.origin === 'local_response_to_cloud'
            ? state.reviewTopics
            : (proposal.reviewTopics ?? []),
      };
    }

    case 'FAIL_LOCAL_JOB': {
      if (action.sessionGeneration !== state.sessionGeneration) return state;
      if (!state.activeLocalJob || state.activeLocalJob.requestId !== action.requestId) {
        return state;
      }
      return {
        ...state,
        activeLocalJob: null,
        localStatus: 'failed',
        localError: action.error,
      };
    }

    case 'CANCEL_LOCAL_JOB': {
      if (action.sessionGeneration !== state.sessionGeneration) return state;
      if (!state.activeLocalJob || state.activeLocalJob.requestId !== action.requestId) {
        return state;
      }
      return {
        ...state,
        activeLocalJob: null,
        localStatus: 'idle',
        localError: null,
      };
    }

    case 'START_CLOUD_JOB': {
      // Appendix C: allow ONLY ONE active cloud dispatch at a time
      if (state.activeCloudJob !== null) {
        return state;
      }

      let nextState = state;
      if (action.commitPendingProposal && state.pendingProposal) {
        const visibleText = getVisibleProposalText(state);
        if (visibleText !== state.candidateText) {
          nextState = {
            ...state,
            ...commitCandidateText(state, visibleText),
          };
        } else {
          nextState = {
            ...state,
            pendingProposal: null,
          };
        }
      }

      // Freeze exact snapshot that matches the approved visible text
      const frozenSnapshot = action.snapshot;
      const job: ActiveJob = {
        requestId: action.requestId,
        sessionGeneration: nextState.sessionGeneration,
        snapshot: frozenSnapshot,
        rehearsal: action.rehearsal,
        privateContextRevision: nextState.privateContextRevision,
        startedAt: action.startedAt,
      };

      return {
        ...nextState,
        cloudStatus: 'running',
        cloudError: null,
        activeCloudJob: job,
        lastRetryableCloudSnapshot: action.rehearsal ? null : frozenSnapshot,
      };
    }

    case 'DISPATCH_CLOUD_REQUEST': {
      const job = state.activeCloudJob;
      if (job?.requestId !== action.requestId || state.receipts.some(r => r.receiptId === action.receiptId)) return state;
      const payload = buildCloudReviewPayload(job.snapshot);
      const payloadBytes = getPayloadByteLength(payload);

      const receipt: SessionReceipt = {
        scope: action.scope,
        receiptId: action.receiptId,
        requestId: action.requestId,
        dispatchedAt: action.dispatchedAt,
        completedAt: null,
        status: 'dispatched',
        snapshot: job.snapshot,
        payloadBytes,
        requestedModel: action.requestedModel,
        inferenceSource: null,
        errorMessage: null,
      };

      return { ...state, receipts: [...state.receipts, receipt] };
    }

    case 'COMPLETE_CLOUD_JOB': {
      const { review, receiptId } = action;
      if (review.sessionGeneration !== state.sessionGeneration) {
        return state;
      }
      if (!state.activeCloudJob || state.activeCloudJob.requestId !== review.requestId) {
        return state;
      }

      const nextReceipts = state.receipts.map((r) =>
        r.receiptId === receiptId
          ? {
              ...r,
              status: 'received' as const,
              ratings: summarizeReviewRatings(review),
              completedAt: review.completedAt,
              inferenceSource: review.inferenceSource,
              errorMessage: null,
            }
          : r,
      );

      // Appendix C: "Keep the dispatched snapshot immutable; attach its result only to that version and coverage."
      // Even if the candidate changed mid-flight, the review stays attached to its own `review.snapshot`,
      // and `isCloudReviewStale` will accurately label it "Changed since cloud review".
      return {
        ...state,
        activeCloudJob: null,
        cloudStatus: 'completed',
        cloudError: null,
        previousCloudReview: state.cloudReview ?? state.previousCloudReview,
        cloudReview: review,
        receipts: nextReceipts,
      };
    }

    case 'STOP_CLOUD_JOB': {
      // Starting a new draft preserves receipts. A late cancellation may settle only its own receipt.
      const receipts = state.receipts.map(r => r.receiptId === action.receiptId && r.requestId === action.requestId && r.status === 'dispatched'
        ? { ...r, status: 'unknown' as const, completedAt: action.completedAt, errorMessage: 'Stopped after sending. The provider may have received this version.' } : r);
      if (state.activeCloudJob?.requestId !== action.requestId) return { ...state, receipts };
      return { ...state, receipts, cloudStatus: state.cloudReview ? 'completed' : 'idle', cloudError: null,
        activeCloudJob: null, lastRetryableCloudSnapshot: null };
    }

    case 'FAIL_CLOUD_JOB': {
      if (action.sessionGeneration !== state.sessionGeneration) {
        return state;
      }
      if (!state.activeCloudJob || state.activeCloudJob.requestId !== action.requestId) {
        return state;
      }

      const nextReceipts = state.receipts.map((r) =>
        r.receiptId === action.receiptId
          ? {
              ...r,
              status: action.outcomeStatus,
              completedAt: action.completedAt,
              errorMessage: action.error,
            }
          : r,
      );

      return {
        ...state,
        activeCloudJob: null,
        cloudStatus: 'failed',
        cloudError: action.error,
        receipts: nextReceipts,
      };
    }

    case 'LOAD_EXAMPLE': {
      const nextGen = state.sessionGeneration + 1;
      const excerpts: Excerpt[] = action.example.excerpts.map((ex, idx) => ({
        id: `example_ex_${idx + 1}_${nextGen}`,
        sourceId: `E${idx + 1}`,
        localLabel: ex.localLabel,
        text: ex.text,
        suppliedDate: ex.suppliedDate,
        selected: ex.selected,
      }));
      return {
        ...createInitialWorkspaceState(nextGen),
        exampleTag: { id: action.example.id, label: action.example.badge },
        candidateText: action.example.candidateText,
        privateNote: action.example.privateNote,
        intendedPoint: action.example.intendedPoint,
        explicitKeepOuts: [...action.example.explicitKeepOuts],
        excerpts,
        nextExcerptNumber: excerpts.length + 1,
      };
    }

    case 'NEW_DRAFT':
      return workspaceReducer({
        ...createInitialWorkspaceState(state.sessionGeneration + 1),
        receipts: state.receipts,
      }, { type: 'REPLACE_EXCERPTS', excerpts: action.excerpts });
    case 'CLEAR_WORKSPACE': {
      // Appendix C: advance sessionGeneration so any late local or cloud results are discarded
      return createInitialWorkspaceState(state.sessionGeneration + 1);
    }

    default:
      return state;
  }
}
