import { useEffect, useMemo, useState } from 'react';
import { localTopicHeading } from '../domain/concerns';
import { formatCompactDate } from '../domain/relevance';
import { applyAcceptedEdits, keepOutCount } from '../domain/validation';
import {
  CLOUD_MODEL_OPTIONS,
  TOPIC_LABELS,
  type AttributeRating,
  type CloudReviewResult,
  type LocalProposal,
  type ReviewTopic,
  type ValidatedAtomicEdit,
  type ValidatedCitation,
} from '../domain/types';
import { ChevDown, ChevRight, StatusGlyph } from './WorkspaceIcons';

function renderExcerptSnippet(fullText: string, exactQuote: string) {
  const idx = fullText.indexOf(exactQuote);
  if (idx < 0) return <b>{exactQuote}</b>;
  const start = Math.max(0, idx - 34);
  const end = Math.min(fullText.length, idx + exactQuote.length + 40);
  const before = (start > 0 ? '…' : '') + fullText.slice(start, idx).replace(/^\S*\s/, start > 0 ? '' : '$&');
  const after = fullText.slice(idx + exactQuote.length, end) + (end < fullText.length ? '…' : '');
  return (
    <>
      {before}
      <b>{exactQuote}</b>
      {after}
    </>
  );
}

interface FindingRowModel {
  readonly key: string;
  readonly topic: ReviewTopic;
  readonly label: string;
  readonly kind: 'exposed' | 'changed' | 'already_public' | 'conflict';
  readonly statusText: string;
  readonly summary: string;
  readonly draftCitations: readonly ValidatedCitation[];
  readonly excerptCitations: readonly ValidatedCitation[];
  readonly edits: readonly ValidatedAtomicEdit[];
  readonly note: string | null;
}

/**
 * Multi-concern expandable results panel inside the m17 workspace box.
 * Renders four distinct concern states:
 *   - Changed (green check) / Exposed (red target) with vertical hairline clue chains
 *   - Already public (amber half-circle) with earlier-post clue chain
 *   - Conflict (alert circle) when removing the clue would destroy the writer's point
 *   - Nothing found (quiet dashed circle) grouping all low concerns into one bottom row
 */
export function ResultsPanel({
  review,
  previousReview,
  proposal,
  stale,
  viewMode,
  privateNote,
  keepOutPhrases = [],
  cloudFailed,
  cloudError,
  canRetryCloud,
  currentModel,
  canRunLocalResponse,
  onToggleEdit,
  onEditReplacement,
  onRetryCloud,
  onRetryWithModel,
  onReread,
  onRunLocalResponse,
  onContinueToCloud,
}: {
  review: CloudReviewResult | null;
  previousReview: CloudReviewResult | null;
  proposal: LocalProposal | null;
  stale: boolean;
  viewMode: 'before' | 'after';
  privateNote: string;
  keepOutPhrases?: readonly string[];
  cloudFailed: boolean;
  cloudError: string | null;
  canRetryCloud: boolean;
  currentModel: string;
  canRunLocalResponse: boolean;
  onToggleEdit: (editId: string) => void;
  onEditReplacement: (editId: string, replacementText: string) => void;
  onRetryCloud: () => void;
  onRetryWithModel: (modelId: string) => void;
  onReread: () => void;
  onRunLocalResponse: () => void;
  onContinueToCloud: () => void;
}) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState('');

  const excerptBySourceId = useMemo(
    () => new Map(review?.snapshot.excerpts.map(ex => [ex.sourceId, ex])),
    [review],
  );

  const linkedProposal =
    proposal && review && proposal.linkedCloudReviewId === review.reviewId ? proposal : null;

  const prepProposal =
    proposal && proposal.origin === 'local_preparation' && (!review || !linkedProposal)
      ? proposal
      : null;

  const prepAppliedCount = viewMode === 'after'
    ? prepProposal?.edits.filter(e => e.accepted && e.originalText !== e.replacementText).length ?? 0
    : 0;
  const editingKeepOut = useMemo(() => {
    if (!editingId || !linkedProposal || !keepOutPhrases.length) return;
    const edits = linkedProposal.edits.map(edit => edit.id === editingId
      ? { ...edit, accepted: true, replacementText: editingDraft }
      : edit);
    const preview = applyAcceptedEdits(linkedProposal.snapshot.candidateText, edits);
    return keepOutPhrases.find(phrase => keepOutCount(preview, phrase) > 0);
  }, [editingId, editingDraft, linkedProposal, keepOutPhrases]);

  const rows: FindingRowModel[] = useMemo(() => {
    const out: FindingRowModel[] = [];

    if (review) {
      // 1. Elevated findings (actionable on this post)
      for (const finding of review.findings) {
        const assessment = linkedProposal?.findingAssessments.find((a) => a.findingId === finding.id);
        const allCites =
          finding.citations.length > 0 ? finding.citations : (assessment?.locatedCitations ?? []);
        const draftCitations = allCites.filter((c) => c.sourceId === 'CANDIDATE');
        const excerptCitations = allCites.filter((c) => c.sourceId !== 'CANDIDATE');

        const linkedEdits = linkedProposal
          ? assessment?.editIds?.length
            ? linkedProposal.edits.filter((e) => assessment.editIds!.includes(e.id))
            : review.findings.length === 1
              ? linkedProposal.edits
              : linkedProposal.edits.filter((e) =>
                  draftCitations.some((c) => c.matchStart < e.end && e.start < c.matchEnd),
                )
          : [];

        const applied = linkedEdits.filter(e => e.accepted && e.replacementText !== e.originalText);
        const customized = applied.some(e => e.editedByUser);
        const isConflict = assessment?.stance === 'unresolved_conflict';

        let kind: FindingRowModel['kind'] = 'exposed';
        let statusText = 'Exposed';
        if (isConflict) {
          kind = 'conflict';
          statusText = 'Conflict';
        } else if (linkedEdits.length > 0 && viewMode === 'after') {
          if (applied.length === linkedEdits.length) {
            kind = 'changed';
            statusText = customized ? 'Edited by you' : 'Changed';
          } else {
            statusText = applied.length ? 'Partly changed' : 'Kept';
          }
        } else if (assessment?.stance === 'not_located') {
          kind = 'exposed';
          statusText = 'Needs review';
        } else if (assessment?.stance === 'deliberately_retained' && linkedEdits.length === 0) {
          kind = 'exposed';
          statusText = 'Needs review';
        }

        const totalClues = Math.max(draftCitations.length, linkedEdits.length) + excerptCitations.length;
        const label = localTopicHeading(finding.topic, privateNote);
        const summary = isConflict
          ? linkedProposal?.conflictExplanation || assessment?.note || 'Removing this detail would change your question'
          : totalClues >= 2 && excerptCitations.length > 0
            ? `${totalClues} clues link this post with ${excerptCitations.length} earlier ${excerptCitations.length === 1 ? 'post' : 'posts'}`
            : draftCitations.length > 0
              ? `This post mentions “${draftCitations[0]!.exactQuote}”`
              : linkedEdits.length > 0
                ? `Flagged “${linkedEdits[0]!.originalText}” in this post`
                : assessment?.note || `Elevated ${TOPIC_LABELS[finding.topic].toLowerCase()} risk`;

        out.push({
          key: `elev_${finding.id}`,
          topic: finding.topic,
          label,
          kind,
          statusText,
          summary,
          draftCitations,
          excerptCitations,
          edits: linkedEdits,
          note: !isConflict && viewMode === 'after' && (customized || applied.length < linkedEdits.length)
            ? 'Check again to assess the wording you chose.'
            : isConflict || assessment?.stance === 'not_located' || (assessment?.stance === 'deliberately_retained' && linkedEdits.length === 0)
            ? (assessment?.note ?? linkedProposal?.conflictExplanation ?? null)
            : null,
        });
      }

      // 2. Already public attributes (disclosed in earlier posts only; draft adds nothing)
      const alreadyPublic = (review.attributes ?? []).filter(
        (a): a is AttributeRating & { level: 'already_public' } => a.level === 'already_public',
      );
      for (const attr of alreadyPublic) {
        const excerptCitations = (attr.citations ?? []).filter((c) => c.sourceId !== 'CANDIDATE');
        const distinctPosts = new Set(excerptCitations.map((c) => c.sourceId)).size;
        const label = localTopicHeading(attr.topic, privateNote);
        const firstQuote = excerptCitations[0]?.exactQuote;
        const summary =
          distinctPosts > 0 && firstQuote
            ? `${distinctPosts} earlier ${distinctPosts === 1 ? 'post mentions' : 'posts mention'} “${firstQuote}”`
            : 'Already disclosed in your earlier posts';

        out.push({
          key: `pub_${attr.topic}`,
          topic: attr.topic,
          label,
          kind: 'already_public',
          statusText: 'Already public',
          summary,
          draftCitations: [],
          excerptCitations,
          edits: [],
          note: 'This draft adds no new clue here, but these earlier posts already expose it.',
        });
      }
    }

    return out;
  }, [review, linkedProposal, viewMode, privateNote]);

  const lowTopics = useMemo(() => {
    if (!review?.attributes) return [];
    return review.attributes
      .filter((a) => a.level === 'low')
      .map((a) => localTopicHeading(a.topic, privateNote));
  }, [review, privateNote]);

  // Delta indicators when re-checking after an edit (e.g. "Location: Elevated → Low")
  const loweredTopics = useMemo(() => {
    if (!review?.attributes || !previousReview?.attributes) return [];
    const prevElevated = new Set(
      previousReview.attributes.filter((a) => a.level === 'elevated').map((a) => a.topic),
    );
    return review.attributes
      .filter((a) => a.level === 'low' && prevElevated.has(a.topic))
      .map((a) => localTopicHeading(a.topic, privateNote));
  }, [review, previousReview, privateNote]);

  // Auto-open the first actionable row when a new result arrives.
  const firstActionableKey = rows[0]?.key ?? null;
  useEffect(() => {
    setOpenKey(firstActionableKey);
    setEditingId(null);
  }, [firstActionableKey, review?.reviewId, proposal?.proposalId]);

  const altModels = CLOUD_MODEL_OPTIONS.filter((m) => m.tier === 'free' && m.id !== currentModel).slice(0, 2);

  return (
    <section aria-label="Check results">
      {cloudFailed && (
        <div className="ws-f is-sel">
          <div className="ws-fh" role="alert">
            <StatusGlyph kind="conflict" />
            <b>Review unavailable</b>
            <span className="ws-sub">{cloudError || 'Cloud reading did not finish.'}</span>
            <span className="ws-acc">Failed</span>
            <span />
          </div>
          <div className="ws-clues">
            <div className="ws-cl">
              <span className="ws-cl-note">
                Your draft is unchanged.{' '}
                {canRetryCloud && (
                  <>
                    <button type="button" className="ws-mini-btn" onClick={onRetryCloud}>
                      Preview the same version again
                    </button>{' '}
                    {altModels.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        className="ws-mini-btn"
                        style={{ marginLeft: 4 }}
                        onClick={() => onRetryWithModel(m.id)}
                      >
                        Try {m.label}
                      </button>
                    ))}
                  </>
                )}
              </span>
            </div>
          </div>
        </div>
      )}

      {stale && review && (
        <div className="ws-hint">
          <span style={{ color: 'var(--ws-known)' }}>
            Changed since cloud review — these notes apply to version {review.snapshot.candidateVersion}.
          </span>
          <button type="button" className="ws-mini-btn" onClick={onReread}>
            Refresh reading
          </button>
        </div>
      )}

      {loweredTopics.length > 0 && !stale && (
        <div className="ws-hint" style={{ color: 'var(--ws-change)' }}>
          <span>
            {loweredTopics.join(', ')}: Elevated → Low
          </span>
        </div>
      )}

      {/* Local-preparation edits before a cloud check (e.g. explicit keep-out phrase removed on-device) */}
      {prepProposal && prepProposal.edits.length > 0 && (
        <div className="ws-f is-sel">
          <div className="ws-fh">
            <StatusGlyph kind={prepProposal.edits.every((e) => e.accepted) && viewMode === 'after' ? 'changed' : 'exposed'} />
            <b>On this device</b>
            <span className="ws-sub">
              {prepAppliedCount} of {prepProposal.edits.length} suggested {prepProposal.edits.length === 1 ? 'edit' : 'edits'} applied
            </span>
            <span className="ws-acc">
              {prepProposal.edits.every((e) => e.accepted) && viewMode === 'after' ? 'Changed' : 'Prepared'}
            </span>
            <span />
          </div>
          <div className="ws-clues">
            {prepProposal.edits.map((edit) => (
              <div key={edit.id} className="ws-cl">
                <span className="ws-cl-d">This post</span>
                <span className="ws-cl-t">
                  <span className="ws-cl-t-text">
                    {edit.accepted && viewMode === 'after' ? (
                      <>
                        <s>{edit.originalText}</s>
                        <span className="ws-arr">→</span>
                        <b className="ws-u-chg">{edit.replacementText || '(removed)'}</b>
                      </>
                    ) : (
                      <b>{edit.originalText}</b>
                    )}
                  </span>
                  <span className="ws-cl-actions">
                    <button
                      type="button"
                      className="ws-cl-btn"
                      aria-label={edit.accepted ? `Bring back “${edit.originalText}”` : `Apply “${edit.replacementText}”`}
                      onClick={() => onToggleEdit(edit.id)}
                    >
                      {edit.accepted ? 'Restore' : 'Apply'}
                    </button>
                  </span>
                </span>
              </div>
            ))}
            {prepAppliedCount === prepProposal.edits.length && prepProposal.summary.stillInferable.length > 0 && (
              <div className="ws-cl">
                <span className="ws-cl-note">Still inferable: {prepProposal.summary.stillInferable.join(' ')}</span>
              </div>
            )}
            <div className="ws-cl">
              <span className="ws-cl-note">
                <button type="button" className="ws-mini-btn" onClick={onContinueToCloud}>
                  Continue to Gemini
                </button>
              </span>
            </div>
          </div>
        </div>
      )}

      {prepProposal && prepProposal.edits.length === 0 && prepProposal.outcome === 'unresolved_conflict' && (
        <div className="ws-f is-sel">
          <div className="ws-fh">
            <StatusGlyph kind="conflict" />
            <b>Conflict</b>
            <span className="ws-sub">{prepProposal.conflictExplanation || 'Pinned wording conflicts with a keep-out.'}</span>
            <span className="ws-acc">Blocked</span>
            <span />
          </div>
        </div>
      )}

      {/* Multi-concern cloud + local findings */}
      {rows.map((row) => {
        const isOpen = openKey === row.key;
        return (
          <div key={row.key} className={`ws-f ${isOpen ? 'is-sel' : ''}`}>
            <button
              type="button"
              className="ws-fh"
              aria-expanded={isOpen}
              onClick={() => setOpenKey(isOpen ? null : row.key)}
            >
              <StatusGlyph kind={row.kind} />
              <b>{row.label}</b>
              <span className="ws-sub">{row.summary}</span>
              <span className="ws-acc">{row.statusText}</span>
              {isOpen ? <ChevDown className="ws-chev" /> : <ChevRight className="ws-chev" />}
            </button>

            {isOpen && (
              <div className="ws-clues">
                {/* Draft clues / proposed edits */}
                {row.edits.length > 0
                  ? row.edits.map((edit) => {
                      const isEditing = editingId === edit.id;
                      return (
                        <div key={edit.id} className="ws-cl">
                          <span className="ws-cl-d">This post</span>
                          <span className="ws-cl-t">
                            {isEditing ? (
                              <div style={{ width: '100%' }}>
                                <form
                                  className="ws-inline-edit-form"
                                  onSubmit={(ev) => {
                                    ev.preventDefault();
                                    onEditReplacement(edit.id, editingDraft);
                                    setEditingId(null);
                                  }}
                                >
                                  <input
                                    type="text"
                                    aria-label={`Custom replacement for “${edit.originalText}”`}
                                    value={editingDraft}
                                    autoFocus
                                    onChange={(ev) => setEditingDraft(ev.target.value)}
                                    onKeyDown={(ev) => {
                                      if (ev.key === 'Escape') {
                                        ev.stopPropagation();
                                        setEditingId(null);
                                      }
                                    }}
                                  />
                                  <button type="submit" className="ws-cl-btn">
                                    Save
                                  </button>
                                  <button
                                    type="button"
                                    className="ws-cl-btn"
                                    onClick={() => setEditingId(null)}
                                  >
                                    Cancel
                                  </button>
                                </form>
                                {editingKeepOut && (
                                  <div style={{ fontSize: 11.5, color: 'var(--ws-risk)', marginTop: 4 }} role="alert">
                                    This version includes the keep-out phrase “{editingKeepOut}”.
                                  </div>
                                )}
                              </div>
                            ) : (
                              <>
                                <span className="ws-cl-t-text">
                                  {edit.accepted && viewMode === 'after' ? (
                                    <>
                                      <s>{edit.originalText}</s>
                                      <span className="ws-arr">→</span>
                                      <b className="ws-u-chg">{edit.replacementText || '(removed)'}</b>
                                    </>
                                  ) : (
                                    <b>{edit.originalText}</b>
                                  )}
                                </span>
                                <span className="ws-cl-actions">
                                  <button
                                    type="button"
                                    className="ws-cl-btn"
                                    aria-label={
                                      edit.accepted
                                        ? `Bring back “${edit.originalText}”`
                                        : `Apply “${edit.replacementText}”`
                                    }
                                    onClick={() => onToggleEdit(edit.id)}
                                  >
                                    {edit.accepted ? 'Restore' : 'Apply'}
                                  </button>
                                  <button
                                    type="button"
                                    className="ws-cl-btn"
                                    aria-label={`Edit replacement wording for “${edit.originalText}”`}
                                    onClick={() => {
                                      setEditingId(edit.id);
                                      setEditingDraft(edit.replacementText);
                                    }}
                                  >
                                    Edit
                                  </button>
                                  {edit.editedByUser && edit.suggestedReplacementText !== undefined && (
                                    <button
                                      type="button"
                                      className="ws-cl-btn"
                                      aria-label={`Reset replacement for “${edit.originalText}” to suggestion`}
                                      onClick={() => onEditReplacement(edit.id, edit.suggestedReplacementText!)}
                                    >
                                      Reset
                                    </button>
                                  )}
                                </span>
                              </>
                            )}
                          </span>
                        </div>
                      );
                    })
                  : row.draftCitations.map((cite, idx) => (
                      <div key={`draft_${idx}`} className="ws-cl">
                        <span className="ws-cl-d">This post</span>
                        <span className="ws-cl-t">
                          <span className="ws-cl-t-text">
                            <b>{cite.exactQuote}</b>
                          </span>
                        </span>
                      </div>
                    ))}

                {/* Connected earlier-post clues */}
                {row.excerptCitations.map((cite, idx) => {
                  const ex = excerptBySourceId.get(cite.sourceId);
                  return (
                    <div key={`ex_${cite.sourceId}_${idx}`} className="ws-cl">
                      <span className="ws-cl-d">
                        {formatCompactDate(ex?.suppliedDate ?? '', cite.sourceId)}
                      </span>
                      <span className="ws-cl-t">
                        <span className="ws-cl-t-text">
                          {ex ? renderExcerptSnippet(ex.text, cite.exactQuote) : <b>{cite.exactQuote}</b>}
                        </span>
                      </span>
                    </div>
                  );
                })}

                {row.note && (
                  <div className="ws-cl">
                    <span className="ws-cl-note">
                      {row.note}
                    </span>
                  </div>
                )}

                {canRunLocalResponse && row.edits.length === 0 && row.kind !== 'already_public' && (
                  <div className="ws-cl">
                    <span className="ws-cl-note">
                      <button type="button" className="ws-mini-btn" onClick={onRunLocalResponse}>
                        Draft a minimal edit on this device
                      </button>
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}

      {/* Quiet bottom row combining all clear / low concerns */}
      {review && (lowTopics.length > 0 || rows.length === 0) && (
        <div className="ws-f is-quiet" aria-label="Protected attribute ratings">
          <div className="ws-fh">
            <StatusGlyph kind="clear" />
            <b>
              {lowTopics.length > 0
                ? lowTopics.length <= 3
                  ? lowTopics.join(', ')
                  : `${lowTopics.slice(0, 2).join(', ')} +${lowTopics.length - 2}`
                : 'No issues'}
            </b>
            <span className="ws-sub">
              {rows.length === 0 ? 'Nothing found — no elevated attributes reported' : 'Nothing found'}
            </span>
            <span />
            <span />
          </div>
        </div>
      )}
    </section>
  );
}
