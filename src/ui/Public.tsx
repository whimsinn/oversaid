import type { CSSProperties } from 'react';
import type { CloudReviewResult, FindingAssessment } from '../domain/types';
import { REHEARSAL_MODEL } from '../rehearsal';
import { TOPIC_LABELS } from '../domain/types';
import { type Mark } from './marks';

const STANCE: Record<string, string> = {
  addressed_by_edit: 'Edited the located wording',
  deliberately_retained: 'Wording retained',
  not_located: 'Matching words not located',
  disagree_with_note: 'Disagrees, with a reason',
  unresolved_conflict: 'Meaning and privacy conflict',
};

/** Marks for quoted evidence (cloud citations or locally grounded spans), keyed by source id. */
export function citationMarks(
  review: CloudReviewResult | null,
  texts: Record<string, string>,
  assessments: readonly FindingAssessment[] = [],
): Record<string, Mark[]> {
  const out: Record<string, Mark[]> = {};
  if (!review) return out;
  for (const f of review.findings) {
    const localCitations = assessments.find((a) => a.findingId === f.id)?.locatedCitations ?? [];
    const spans = f.citations.length > 0 ? f.citations : localCitations;
    for (const c of spans) {
      const t = texts[c.sourceId];
      if (t === undefined) continue;
      if (t.slice(c.matchStart, c.matchEnd) === c.exactQuote) {
        (out[c.sourceId] ??= []).push({ start: c.matchStart, end: c.matchEnd, className: 'mk-cite', cite: f.id });
      }
    }
  }
  return out;
}

/** A send that did not come back. Never shown as a clean result; retrying re-opens the explicit preview. */
export function FailedReading({
  error,
  canRetry,
  currentModel,
  onRetry,
  onRetryWithModel,
}: {
  error: string | null;
  canRetry: boolean;
  currentModel?: string;
  onRetry: () => void;
  onRetryWithModel?: (modelId: string) => void;
}) {
  const busyOrQuota = Boolean(error && /quota|busy|rate limit|high demand|timed out/i.test(error));
  const offerAlternate = Boolean(canRetry && busyOrQuota && onRetryWithModel && currentModel !== 'gemini-3.5-flash-lite');
  return (
    <section className="failed" role="alert">
      <p className="failed-h">Review unavailable.</p>
      <p className="failed-p">{error} No rating is available for this review.</p>
      {canRetry && (
        <div className="failed-acts">
          <button type="button" className="quiet" onClick={onRetry}>
            Preview the same version again
          </button>
          {offerAlternate && (
            <button type="button" className="quiet" onClick={() => onRetryWithModel!('gemini-3.5-flash-lite')}>
              Preview with Gemini 3.5 Flash-Lite
            </button>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * What an outside reader took from exactly the words that were sent:
 * attribute ratings from the cloud, and under each elevated attribute, the on-device editor's private grounding and answer.
 */
export function Reading({
  review,
  previousReview = null,
  stale,
  assessments,
  slots,
  hot,
  onHot,
  onReread,
  markOf,
  nameOf,
}: {
  review: CloudReviewResult;
  previousReview?: CloudReviewResult | null;
  stale: boolean;
  assessments: readonly FindingAssessment[];
  /** Colour slot of each earlier post, by source id. */
  slots: Record<string, number>;
  hot: string | null;
  onHot: (findingId: string | null) => void;
  onReread: () => void;
  /** Each source's colour, the same as its circle in the disc. */
  markOf?: (sourceId: string) => string;
  /** Each source's name: 'This post', or an earlier post's date. */
  nameOf?: (sourceId: string) => string;
}) {
  const rehearsal = review.requestedModel === REHEARSAL_MODEL;
  const prevLevelOf = (topic: string) =>
    previousReview && previousReview.reviewId !== review.reviewId
      ? previousReview.attributes?.find((a) => a.topic === topic)?.level
      : undefined;
  return (
    <section className={`reading ${stale ? 'is-stale' : ''}`} aria-label="Outside reading">
      {stale && (
        <p className="stale-row">
          <button type="button" className="flag flag-stale" onClick={onReread}>
            Changed since cloud review
            <small>Preview a fresh reading</small>
          </button>
        </p>
      )}

      {review.attributes && review.attributes.length > 0 && (
        <ul className="rates" aria-label="Protected attribute ratings">
          {review.attributes.map((a) => {
            const prev = prevLevelOf(a.topic);
            const changed = prev && prev !== a.level;
            return (
              <li key={a.topic} className={`rate is-${a.level}`}>
                <b>{TOPIC_LABELS[a.topic]}</b> ·{' '}
                {changed ? (
                  <span className={a.level === 'low' ? 'attr-delta-down' : 'attr-delta-up'}>
                    {prev === 'elevated' ? 'Elevated' : prev === 'already_public' ? 'Already public' : 'Low'} →{' '}
                    {a.level === 'elevated' ? 'Elevated' : a.level === 'already_public' ? 'Already public' : 'Low'}
                  </span>
                ) : (
                  a.level === 'elevated' ? 'Elevated' : a.level === 'already_public' ? 'Already public' : 'Low'
                )}
              </li>
            );
          })}
        </ul>
      )}
      {review.findings.length === 0 ? (
        <p className="say rd-none">{review.rejectedFindingsCount
          ? 'The reader’s proposed connections could not be verified against these words.'
          : 'The reader reported no elevated attributes for this version.'}</p>
      ) : (
        <ol className="findings">
          {review.findings.map((f) => {
            const a = assessments.find((x) => x.findingId === f.id);
            const spans = f.citations.length > 0 ? f.citations : (a?.locatedCitations ?? []);
            const localGrounded = f.citations.length === 0 && spans.length > 0;
            return (
              <li
                key={f.id}
                className={`finding ${hot === f.id ? 'is-hot' : ''}`}
                onMouseEnter={() => onHot(f.id)}
                onMouseLeave={() => onHot(null)}
              >
                <div className="finding-main">
                  <p className="kick">{f.citations.length ? 'Flagged passages' : 'Elevated attribute'}</p>
                  <p className="say">{TOPIC_LABELS[f.topic]}</p>
                  {spans.length > 0 && (
                    <ul
                      className={`quotes ${localGrounded ? 'quotes-local' : ''}`}
                      aria-label={localGrounded ? 'Words located on this device' : 'Quoted words, matched exactly'}
                    >
                      {spans.map((c) => (
                        <li
                          key={c.sourceId + c.matchStart}
                          style={markOf ? ({ '--mk': markOf(c.sourceId) } as CSSProperties) : undefined}
                        >
                          <span className={`src ${c.sourceId === 'CANDIDATE' ? 'src-post' : `s${slots[c.sourceId] ?? 0}`}`}>
                            {nameOf?.(c.sourceId) ??
                              (c.sourceId === 'CANDIDATE' ? 'This post' : `Earlier post ${c.sourceId.replace(/^E/, '')}`)}
                          </span>
                          <q>{c.exactQuote}</q>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                {a && (
                  <p className={`answer st-${a.stance}`}>
                    <b>Your editor, privately: {(STANCE[a.stance] ?? '').toLowerCase()}.</b> {a.note}
                  </p>
                )}
              </li>
            );
          })}
        </ol>
      )}

      <p className="source">
        {rehearsal ? 'Rehearsed reading · scripted, nothing was sent' : `${review.observedModel} · in the cloud`} ·
        version {review.snapshot.candidateVersion} · {review.coverageLabel}
      </p>
    </section>
  );
}
