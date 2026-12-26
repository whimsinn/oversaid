import {
  buildPublicSnapshot,
  fitSendBudget,
  snapshotsEqual,
} from './boundary';
import { inferTopicsFromPrivateNote } from './concerns';
import { clipPost, keepNewest, postKey } from './text';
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
    reviewTopics: null,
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
      /** A post left out while a finished suggestion is open changes later checks, not that suggestion. */
      keepProposal?: boolean;
    }
  | { type: 'REMOVE_EXCERPT'; id: string }
  | { type: 'REPLACE_EXCERPTS'; excerpts: readonly Excerpt[] }
  | { type: 'TOGGLE_PROPOSAL_EDIT'; editId: string }
  | { type: 'UPDATE_PROPOSAL_EDIT'; editId: string; replacementText: string }
  | { type: 'ACCEPT_PROPOSAL' }
  | { type: 'DISMISS_PROPOSAL' }
  | { type: 'MARK_COPIED'; timestamp: string; copiedText: string }
  | { type: 'UNDO_CANDIDATE' }
  | {
      type: 'START_LOCAL_JOB';
      requestId: string;
      snapshot: PublicSnapshot;
      /** Scripted rehearsal of a fictional example: no model runs. */
      rehearsal?: boolean;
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
      /** How much of the archive the reader takes in one send. */
      maxChars?: number;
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
    }
  | {
      type: 'FAIL_CLOUD_JOB';
      requestId: string;
      receiptId: string;
      sessionGeneration: number;
      error: string;
      outcomeStatus: 'failed' | 'unknown';
    }
  | { type: 'LOAD_EXAMPLE'; example: ExamplePreset }
  | { type: 'NEW_DRAFT'; excerpts: readonly Excerpt[] }
  | { type: 'CLEAR_WORKSPACE' };

export function getCurrentPublicSnapshot(state: WorkspaceState): PublicSnapshot {
  return buildPublicSnapshot(state.candidateVersion, state.candidateText, state.excerpts, state.reviewTopics ?? []);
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
  return state.cloudReview !== null && hasChangedSince(state, state.cloudReview.snapshot, state.cloudReview.maxChars);
}

/** Whether every earlier post in this snapshot is still there, still included and still the same. */
export function sentPostsUnchanged(excerpts: readonly Excerpt[], sent: PublicSnapshot): boolean {
  const liveBySource = new Map(excerpts.map((e) => [e.sourceId, e]));
  return sent.excerpts.every((post) => {
    const live = liveBySource.get(post.sourceId);
    return live?.selected && live.text === post.text && live.suppliedDate.trim() === (post.suppliedDate ?? '');
  });
}

/** Whether a check now, with the same limit on its size, would read anything other than this snapshot. */
export function hasChangedSince(state: WorkspaceState, reviewSnap: PublicSnapshot, maxChars?: number): boolean {
  if (
    state.candidateText !== reviewSnap.candidateText ||
    state.candidateVersion !== reviewSnap.candidateVersion
  ) {
    return true;
  }
  const reviewed = reviewSnap.reviewTopics ?? [];
  const topics = state.reviewTopics;
  if (
    topics
      ? reviewed.length !== topics.length || reviewed.some((t, i) => t !== topics[i])
      // The note changed since the topics were chosen. Only a concern the reader was not asked about matters.
      : inferTopicsFromPrivateNote(state.privateNote, state.explicitKeepOuts).some((t) => !reviewed.includes(t))
  ) {
    return true;
  }
  // If any earlier post that was actually sent to the cloud has since been edited, removed, or left out, mark stale.
  if (!sentPostsUnchanged(state.excerpts, reviewSnap)) return true;
  // Reviews read the whole archive by default. When it fits one send, a newly added or re-included
  // post the reader has not seen also makes the review stale. Send order does not matter.
  const { fitted, overflow } = fitSendBudget(state.excerpts, maxChars);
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

/** Adds the pins an undone edit had dropped, unless the writer has pinned the same words again since. */
function withLostPins(pins: readonly ExactPin[], lost: readonly ExactPin[] = []): ExactPin[] {
  return [...pins, ...lost.filter((pin) => !pins.some((p) => p.start === pin.start && p.end === pin.end))];
}

function invalidateLocalProposals(state: WorkspaceState, clearTopics = false): Partial<WorkspaceState> {
  return {
    ...(clearTopics ? { reviewTopics: null } : {}),
    pendingProposal: null,
    activeLocalJob: null,
    localStatus: state.localStatus === 'running' ? 'idle' : state.localStatus,
    localError: null,
  };
}

function commitCandidateText(state: WorkspaceState, nextText: string): Partial<WorkspaceState> {
  if (nextText === state.candidateText) return invalidateLocalProposals(state);

  const pins = reconcilePinsAfterTextChange(state.candidateText, nextText, state.pins);
  const lostPins = state.pins.filter((pin) => !pins.some((kept) => kept.id === pin.id));
  return {
    candidateHistory: [
      ...state.candidateHistory,
      { version: state.candidateVersion, text: state.candidateText, ...(lostPins.length > 0 ? { lostPins } : {}) },
    ],
    candidateVersion: state.candidateVersion + 1,
    candidateText: nextText,
    pins,
    ...invalidateLocalProposals(state),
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
      const selected = state.candidateText.slice(Math.max(0, action.start), Math.max(0, action.end));
      const selectedText = selected.trim();
      if (!selectedText) return state;
      const start = Math.max(0, action.start) + selected.indexOf(selectedText);
      const end = start + selectedText.length;
      if (state.pins.some((p) => p.start === start && p.end === end)) return state;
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
        // Every earlier post is reviewed unless the writer leaves it out.
        selected: true,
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
      const seen = new Set(state.excerpts.map((e) => postKey(e.text)));
      const fresh: Array<{ text: string; suppliedDate: string; localLabel?: string; selected?: boolean }> = [];
      for (const item of action.items) {
        const text = clipPost(item.text.trim());
        const key = postKey(text);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        fresh.push({ ...item, text, suppliedDate: item.suppliedDate?.trim() ?? '' });
      }
      const stamp = Date.now();
      const added = keepNewest(fresh, remaining).map((item, i): Excerpt => {
        const num = state.nextExcerptNumber + i;
        return {
          id: `ex_${num}_${stamp}_${i}`,
          sourceId: `E${num}`,
          localLabel: item.localLabel?.trim() || `Earlier post ${num}`,
          text: item.text,
          suppliedDate: item.suppliedDate,
          selected: item.selected ?? true,
        };
      });
      if (added.length === 0) return state;
      return {
        ...state,
        excerpts: [...state.excerpts, ...added],
        nextExcerptNumber: state.nextExcerptNumber + added.length,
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
        ...(action.keepProposal ? {} : invalidateLocalProposals(state)),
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
      // A sync that brings back the same posts must not discard a suggestion or renumber what a review cites.
      if (
        action.excerpts.length === state.excerpts.length &&
        action.excerpts.every((ex, i) => {
          const now = state.excerpts[i]!;
          return ex.id === now.id && ex.text === now.text && ex.suppliedDate === now.suppliedDate &&
            ex.selected === now.selected && ex.localLabel === now.localLabel;
        })
      ) {
        return state;
      }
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
      // Copy commits the exact preview it copies.
      // When the writer explicitly copied the "Before" (original) text, keep the draft and proposal intact.
      const keepDraft = !state.pendingProposal || action.copiedText === state.candidateText;
      return {
        ...state,
        ...(keepDraft ? {} : commitCandidateText(state, action.copiedText)),
        lastCopiedAt: action.timestamp,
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
        pins: withLostPins(
          reconcilePinsAfterTextChange(state.candidateText, previous.text, state.pins),
          previous.lostPins,
        ),
        ...invalidateLocalProposals(state),
      };
    }

    case 'START_LOCAL_JOB': {
      const job: ActiveJob = {
        requestId: action.requestId,
        sessionGeneration: state.sessionGeneration,
        snapshot: action.snapshot,
        rehearsal: action.rehearsal,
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
      // Reject late/stale local results if generation, requestId, public snapshot, or private context changed
      if (proposal.sessionGeneration !== state.sessionGeneration) return state;
      if (!state.activeLocalJob || state.activeLocalJob.requestId !== proposal.requestId) {
        return state;
      }
      if (
        proposal.privateContextRevision !== state.privateContextRevision ||
        (proposal.origin === 'local_response_to_cloud'
          ? !snapshotsEqual(proposal.snapshot, state.cloudReview?.snapshot ?? null) ||
            state.candidateText !== proposal.snapshot.candidateText ||
            state.candidateVersion !== proposal.snapshot.candidateVersion
          : // Any change to the draft or the included posts has already ended this job.
            !snapshotsEqual(proposal.snapshot, state.activeLocalJob.snapshot))
      ) {
        return { ...state, activeLocalJob: null, localStatus: 'idle' };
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
            : (state.reviewTopics ?? (proposal.reviewTopics?.length ? proposal.reviewTopics : null)),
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
      // Allow ONLY ONE active cloud dispatch at a time
      if (state.activeCloudJob !== null) {
        return state;
      }

      const job: ActiveJob = {
        requestId: action.requestId,
        sessionGeneration: state.sessionGeneration,
        snapshot: action.snapshot,
        rehearsal: action.rehearsal,
        maxChars: action.maxChars,
      };

      return {
        ...state,
        cloudStatus: 'running',
        cloudError: null,
        activeCloudJob: job,
        lastRetryableCloudSnapshot: action.rehearsal ? null : action.snapshot,
        lastRetryableMaxChars: action.maxChars,
      };
    }

    case 'DISPATCH_CLOUD_REQUEST': {
      const job = state.activeCloudJob;
      if (job?.requestId !== action.requestId || state.receipts.some(r => r.receiptId === action.receiptId)) return state;
      const receipt: SessionReceipt = {
        scope: action.scope,
        receiptId: action.receiptId,
        requestId: action.requestId,
        dispatchedAt: action.dispatchedAt,
        status: 'dispatched',
        snapshot: job.snapshot,
        requestedModel: action.requestedModel,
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
              errorMessage: null,
            }
          : r,
      );

      // Keep the dispatched snapshot immutable and attach its result only to that version.
      // Even if the candidate changed mid-flight, the review stays attached to its own `review.snapshot`,
      // and `isCloudReviewStale` will accurately label it "Changed since cloud review".
      return {
        ...state,
        activeCloudJob: null,
        cloudStatus: 'completed',
        cloudError: null,
        previousCloudReview: state.cloudReview ?? state.previousCloudReview,
        cloudReview: { ...review, maxChars: state.activeCloudJob.maxChars },
        receipts: nextReceipts,
      };
    }

    case 'STOP_CLOUD_JOB': {
      // Starting a new draft preserves receipts. A late cancellation may settle only its own receipt.
      const receipts = state.receipts.map(r => r.receiptId === action.receiptId && r.requestId === action.requestId && r.status === 'dispatched'
        ? { ...r, status: 'unknown' as const, errorMessage: 'Stopped after sending. The provider may have received this version.' } : r);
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
      // Advance sessionGeneration so any late local or cloud results are discarded
      return createInitialWorkspaceState(state.sessionGeneration + 1);
    }
  }
}
