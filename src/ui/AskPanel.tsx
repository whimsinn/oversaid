import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { sendsEffort } from '../ai/cloudProviders';
import { buildCloudReaderUserPrompt } from '../ai/schemas';
import { buildCloudReviewPayload, estimateSendChars, fitSendBudget } from '../domain/boundary';
import { localTopicHeading } from '../domain/concerns';
import { formatCompactDate } from '../domain/relevance';
import {
  cloudThinkingForPostCount,
  LIMITS,
  REVIEW_TOPICS,
  TOPIC_LABELS,
  type CloudBillingTier,
  type Excerpt,
  type PublicSnapshot,
  type ReviewTopic,
} from '../domain/types';
import type { CloudReader } from '../domain/cloudReader';

/** Rows listed before "show all", and per "show more" after that. */
const COLLAPSED_ROWS = 4;
const ROW_PAGE = 200;

/**
 * Inline approval panel inside the workspace box ("Send to Gemini?", or whoever the writer chose).
 * Stages the writer's whole archive by default (most relevant first) so the writer excludes posts
 * rather than picking them. Supports search and bulk exclusion, adds posts that did not fit a very
 * large archive's send, and expands "Review details" for full wire inspection, topic
 * controls, cloud model details, and the local-only exclusion seal.
 */
export function AskPanel({
  snapshot,
  stagedExcerpts,
  unpickedExcerpts,
  reasonById,
  privateNote,
  holdsKeepOut,
  bytes,
  live,
  rehearsal,
  retry,
  onNewPreview,
  cloudDetail,
  billingTier,
  reader,
  freeLeft,
  onUseKey,
  detailsOpen,
  seal,
  onSetExcerptsSelected,
  onAddUnpicked,
  onRemoveTopic,
  onAddTopic,
}: {
  snapshot: PublicSnapshot;
  stagedExcerpts: readonly Excerpt[];
  unpickedExcerpts: readonly Excerpt[];
  reasonById: Readonly<Record<string, string>>;
  privateNote: string;
  holdsKeepOut: (text: string) => boolean;
  bytes: number;
  live: boolean;
  rehearsal: boolean;
  retry: boolean;
  onNewPreview?: () => void;
  cloudDetail: string;
  billingTier?: CloudBillingTier;
  reader: CloudReader;
  /** Reviews left with the included model. */
  freeLeft: number;
  onUseKey: () => void;
  detailsOpen: boolean;
  seal: {
    noteChars: number;
    hasPoint: boolean;
    keepOuts: number;
    pins: number;
    versions: number;
    labels: number;
    leftOut: number;
  };
  onSetExcerptsSelected?: (ids: readonly string[], selected: boolean) => void;
  onAddUnpicked?: (excerpt: Excerpt) => void;
  onRemoveTopic?: (topic: ReviewTopic) => void;
  onAddTopic?: (topic: ReviewTopic) => void;
}) {
  const [rowLimit, setRowLimit] = useState(COLLAPSED_ROWS);
  const [rowQuery, setRowQuery] = useState('');
  const [pickingMore, setPickingMore] = useState(false);
  const [pickQuery, setPickQuery] = useState('');
  const [addingTopic, setAddingTopic] = useState(false);
  const [rawOpen, setRawOpen] = useState(false);
  const [onlyPrivate, setOnlyPrivate] = useState(false);
  const headingRef = useRef<HTMLElement>(null);
  // The button that led here is gone. Start at the question, so the consent step is read out.
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body) headingRef.current?.focus({ preventScroll: true });
  }, []);

  const selectedCount = stagedExcerpts.filter((e) => e.selected && e.text.trim().length > 0).length;
  const sentChars = fitSendBudget(stagedExcerpts, reader.maxChars).chars;
  /** Whether one more post still fits this review's size budget. */
  const fits = (ex: Excerpt) =>
    selectedCount < LIMITS.MAX_EXCERPTS &&
    sentChars + estimateSendChars(ex.text, ex.suppliedDate.trim()) <= reader.maxChars;
  const topics = snapshot.reviewTopics ?? [];
  const remainingTopics = REVIEW_TOPICS.filter((t) => !topics.includes(t));
  const rawJson = useMemo(
    () => (rawOpen ? buildCloudReaderUserPrompt(buildCloudReviewPayload(snapshot)) : ''),
    [rawOpen, snapshot],
  );

  const topicPhrase = useMemo(() => {
    if (topics.length === 0) return '';
    const labels = topics.map((t) => localTopicHeading(t, privateNote).toLowerCase());
    if (labels.length === 1) return labels[0]!;
    return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
  }, [topics, privateNote]);

  const privateRows = useMemo(() => stagedExcerpts.filter((e) => holdsKeepOut(e.text)), [stagedExcerpts, holdsKeepOut]);
  const privateIncluded = privateRows.filter((e) => e.selected);
  const privateIn = [
    ...(holdsKeepOut(snapshot.candidateText) ? ['this post'] : []),
    ...(privateIncluded.length > 0
      ? [`${privateIncluded.length.toLocaleString()} earlier ${privateIncluded.length === 1 ? 'post' : 'posts'}`]
      : []),
  ];

  const rowNeedle = rowQuery.trim().toLowerCase();
  const matchingRows = useMemo(() => {
    const rows = onlyPrivate ? privateRows : stagedExcerpts;
    return rowNeedle
      ? rows.filter((e) => e.text.toLowerCase().includes(rowNeedle) || e.suppliedDate.toLowerCase().includes(rowNeedle))
      : rows;
  }, [rowNeedle, onlyPrivate, privateRows, stagedExcerpts]);
  const shownLimit = rowNeedle || onlyPrivate ? Math.max(rowLimit, ROW_PAGE) : rowLimit;
  const displayedExcerpts = matchingRows.slice(0, shownLimit);
  const hiddenCount = matchingRows.length - displayedExcerpts.length;
  const matchingIncluded = rowNeedle ? matchingRows.filter((e) => e.selected) : [];
  /** The matching posts that still fit this review, for including them all at once. */
  const matchingThatFit = useMemo(
    () => rowNeedle && matchingRows.every((e) => !e.selected)
      ? fitSendBudget([...stagedExcerpts, ...matchingRows.map((e) => ({ ...e, selected: true }))], reader.maxChars).fitted.slice(selectedCount)
      : [],
    [rowNeedle, matchingRows, stagedExcerpts, reader.maxChars, selectedCount],
  );
  const canEdit = !retry && Boolean(onSetExcerptsSelected);

  const filteredUnpicked = useMemo(() => {
    if (!pickingMore) return [];
    const q = pickQuery.trim().toLowerCase();
    return unpickedExcerpts
      .filter((e) => !q || e.text.toLowerCase().includes(q) || e.suppliedDate.toLowerCase().includes(q))
      .slice(0, 8);
  }, [pickingMore, pickQuery, unpickedExcerpts]);

  /** Every post the writer has not left out: staged rows (sent or excluded here) plus any that did not fit. */
  const totalLibraryEligible = stagedExcerpts.length + unpickedExcerpts.length;
  const canAddMore = unpickedExcerpts.length > 0 && !retry && Boolean(onAddUnpicked);

  const sealRows: Array<[string, string, boolean]> = [
    ['Your private note', seal.noteChars > 0 ? `${seal.noteChars} characters` : 'empty', seal.noteChars > 0],
    ['The point of the post', seal.hasPoint ? 'written' : 'empty', seal.hasPoint],
    ['Phrases that must stay out', String(seal.keepOuts), seal.keepOuts > 0],
    ['Words marked to keep', String(seal.pins), seal.pins > 0],
    ['Earlier posts over the size limit', String(unpickedExcerpts.length), unpickedExcerpts.length > 0],
    ['Earlier posts you left out', String(seal.leftOut), seal.leftOut > 0],
    ['Your labels for earlier posts', String(seal.labels), seal.labels > 0],
    ['Earlier versions of this post', String(seal.versions), seal.versions > 0],
  ];

  const subtitle = (() => {
    const topicPart = topicPhrase ? `. Checks for clues about ${topicPhrase}.` : '.';
    if (selectedCount === 0) return `This post only${topicPart}`;
    const n = selectedCount.toLocaleString();
    let postPart: string;
    if (retry) {
      postPart = `This post and ${n} earlier ${selectedCount === 1 ? 'post' : 'posts'}`;
    } else if (selectedCount < totalLibraryEligible) {
      postPart = `This post and ${n} of ${totalLibraryEligible.toLocaleString()} earlier posts`;
    } else {
      postPart = selectedCount === 1 ? 'This post and your earlier post' : `This post and all ${n} earlier posts`;
    }
    return `${postPart}${topicPart}`;
  })();
  const scopeNote = retry
    ? ''
    : unpickedExcerpts.length > 0
      ? `${unpickedExcerpts.length.toLocaleString()} more ${unpickedExcerpts.length === 1 ? 'post does' : 'posts do'} not fit in this review. Uncheck a post to make room for another.`
      : selectedCount > 0
        ? 'Uncheck a post to leave it out of this review and future checks.'
        : '';

  return (
    <section
      aria-label={!live && rehearsal ? 'Rehearse this reading?' : `Send to ${reader.name}?`}
      data-testid="cloud-boundary-preview"
    >
      <div className="ws-askh">
        <b ref={headingRef} tabIndex={-1} role="heading" aria-level={2}>
          {!live && rehearsal
            ? 'Preview the scripted review?'
            : retry
              ? `Send this exact version to ${reader.name} again?`
              : `Send to ${reader.name}?`}
        </b>
        <p>{subtitle}</p>
        {onNewPreview && (
          <p role="alert">
            This model can’t fit all the earlier posts in this retry.{' '}
            <button type="button" className="ws-mini-btn" onClick={onNewPreview}>Preview current draft</button>
          </p>
        )}
        {scopeNote && <p style={{ fontSize: 12, color: 'var(--ws-faint)', marginTop: 3 }}>{scopeNote}</p>}
        {!live && !rehearsal && (
          <p style={{ color: 'var(--ws-risk)', marginTop: 4 }}>
            {reader.name} is unavailable. {cloudDetail}{' '}
            <button type="button" className="ws-mini-btn" onClick={onUseKey}>Use your own API key</button>
          </p>
        )}
        {live && (
          <p style={{ fontSize: 12, color: 'var(--ws-faint)', marginTop: 3 }}>
            {reader.provider
              ? `Goes straight from this browser to ${reader.name} with your API key, under their terms.${reader.provider === 'openrouter' ? ' OpenRouter passes it to the company running the model.' : ''}`
              : `${billingTier === 'paid'
                ? 'Google processes the approved text under its paid Gemini API terms.'
                : 'Use fictional posts for the free-tier demo.'} ${freeLeft === 0 ? 'No free reviews left.' : `${freeLeft} free ${freeLeft === 1 ? 'review' : 'reviews'} left.`}`}{' '}
              Your private note stays on this device. <a href="/privacy.html" target="_blank" rel="noopener">Privacy policy</a>
          </p>
        )}
      </div>

      {(privateIn.length > 0 || onlyPrivate) && (
        <div className="ws-ask-warn">
          <span role="alert">
            {privateIn.length > 0
              ? `A phrase you marked private still appears in ${privateIn.join(' and ')}. Check the wording before you send it.`
              : 'No phrase you marked private is in this send.'}
          </span>
          {(privateRows.length > 0 || onlyPrivate) && (
            <button type="button" className="ws-mini-btn" onClick={() => setOnlyPrivate((v) => !v)}>
              {onlyPrivate ? 'Show all posts' : privateRows.length === 1 ? 'Show that post' : 'Show those posts'}
            </button>
          )}
          {canEdit && privateIncluded.length > 0 && (
            <button
              type="button"
              className="ws-mini-btn"
              onClick={() => onSetExcerptsSelected?.(privateIncluded.map((e) => e.id), false)}
            >
              Leave out {privateIncluded.length.toLocaleString()} matching
            </button>
          )}
        </div>
      )}

      {(stagedExcerpts.length > 0 || canAddMore) && (
        <div role="region" aria-label="Earlier posts included in this send">
          {canEdit && stagedExcerpts.length > 2 * COLLAPSED_ROWS && (
            <div className="ws-srow-more">
              <input
                type="search"
                aria-label="Find earlier posts in this send"
                placeholder="Find a post to leave out…"
                value={rowQuery}
                onChange={(e) => setRowQuery(e.target.value)}
                style={{
                  flex: '1 1 160px',
                  minWidth: 0,
                  border: '1px solid var(--ws-edge)',
                  borderRadius: 6,
                  padding: '5px 8px',
                  background: 'var(--ws-well)',
                  color: 'var(--ws-ink)',
                  fontSize: 13,
                }}
              />
              {rowNeedle && matchingRows.length > 0 && (
                <button
                  type="button"
                  disabled={matchingIncluded.length === 0 && matchingThatFit.length === 0}
                  title={matchingIncluded.length === 0 && matchingThatFit.length === 0 ? 'Uncheck another post to make room.' : undefined}
                  onClick={() =>
                    matchingIncluded.length > 0
                      ? onSetExcerptsSelected?.(matchingIncluded.map((e) => e.id), false)
                      : onSetExcerptsSelected?.(matchingThatFit.map((e) => e.id), true)
                  }
                >
                  {matchingIncluded.length > 0
                    ? `Leave out ${matchingIncluded.length.toLocaleString()} matching`
                    : `Include ${matchingThatFit.length > 0 && matchingThatFit.length < matchingRows.length
                        ? `${matchingThatFit.length.toLocaleString()} of ` : ''}${matchingRows.length.toLocaleString()} matching`}
                </button>
              )}
              {rowNeedle && matchingRows.length === 0 && (
                <span style={{ fontSize: 12, color: 'var(--ws-faint)' }}>No matching posts in this send.</span>
              )}
            </div>
          )}

          {displayedExcerpts.map((ex) => {
            const reason = reasonById[ex.id];
            const blocked = !ex.selected && !fits(ex);
            const isPrivate = holdsKeepOut(ex.text);
            const date = formatCompactDate(ex.suppliedDate, '');
            return (
              <button
                key={ex.id}
                type="button"
                className={`ws-srow ${ex.selected ? '' : 'is-off'}`}
                disabled={!canEdit || blocked}
                title={blocked ? 'Uncheck another post to make room for this one.' : undefined}
                aria-pressed={ex.selected}
                aria-label={`${ex.selected ? `Remove ${ex.sourceId} from` : `Include ${ex.sourceId} in`} this send: ${
                  isPrivate ? 'private phrase, ' : ''}${date ? `${date}, ` : ''}${ex.text.slice(0, 120)}`}
                onClick={() => onSetExcerptsSelected?.([ex.id], !ex.selected)}
              >
                <span className={`ws-ck ${ex.selected ? 'is-on' : ''}`} aria-hidden="true" />
                <span className="ws-srow-d">{formatCompactDate(ex.suppliedDate, ex.sourceId)}</span>
                <span className="ws-srow-t">{ex.text}</span>
                {(isPrivate || reason) && (
                  <span className={`ws-srow-why ${isPrivate ? 'is-private' : ''}`}>{isPrivate ? 'Private phrase' : reason}</span>
                )}
              </button>
            );
          })}

          {(hiddenCount > 0 || rowLimit > COLLAPSED_ROWS || canAddMore) && (
            <div className="ws-srow-more">
              {hiddenCount > 0 && (
                <button type="button" onClick={() => setRowLimit(shownLimit + ROW_PAGE)}>
                  {hiddenCount <= ROW_PAGE
                    ? `${hiddenCount.toLocaleString()} more · show all`
                    : `${hiddenCount.toLocaleString()} more · show ${ROW_PAGE}`}
                </button>
              )}
              {rowLimit > COLLAPSED_ROWS && matchingRows.length > COLLAPSED_ROWS && (
                <button type="button" onClick={() => setRowLimit(COLLAPSED_ROWS)}>
                  Show fewer
                </button>
              )}
              {canAddMore && (
                <button type="button" onClick={() => setPickingMore((v) => !v)}>
                  {pickingMore
                    ? 'Close picker'
                    : `+ Add from ${unpickedExcerpts.length.toLocaleString()} posts over the size limit`}
                </button>
              )}
            </div>
          )}

          {pickingMore && canAddMore && (
            <div className="ws-import-box">
              <input
                type="search"
                aria-label="Search earlier posts over the size limit"
                placeholder="Search posts that did not fit…"
                value={pickQuery}
                onChange={(e) => setPickQuery(e.target.value)}
                style={{
                  border: '1px solid var(--ws-edge)',
                  borderRadius: 6,
                  padding: '5px 8px',
                  background: 'var(--ws-well)',
                  color: 'var(--ws-ink)',
                  fontSize: 13,
                }}
              />
              {filteredUnpicked.map((ex) => {
                const room = fits(ex);
                return (
                  <button
                    key={ex.id}
                    type="button"
                    className="ws-srow"
                    disabled={!room}
                    onClick={() => onAddUnpicked?.(ex)}
                  >
                    <span className="ws-ck" aria-hidden="true" />
                    <span className="ws-srow-d">{formatCompactDate(ex.suppliedDate, ex.sourceId)}</span>
                    <span className="ws-srow-t">{ex.text}</span>
                    <span className="ws-srow-why">{room ? '+ Add' : 'Uncheck one first'}</span>
                  </button>
                );
              })}
              {filteredUnpicked.length === 0 && (
                <span style={{ fontSize: 12, color: 'var(--ws-faint)' }}>No matching posts.</span>
              )}
            </div>
          )}
        </div>
      )}

      {detailsOpen && (
        <div className="ws-wire-drawer" role="region" aria-label="Will be sent">
          <div>
            <p className="ws-wire-sec-title">
              Topic labels sent to {reader.name} ({topics.length}/{LIMITS.MAX_CLOUD_FINDINGS})
            </p>
            <div className="ws-wire-topics">
              {topics.map((topic) => (
                <span key={topic} className="ws-chip">
                  {TOPIC_LABELS[topic]}
                  {onRemoveTopic && (
                    <button
                      type="button"
                      aria-label={`Remove ${topic} hint`}
                      onClick={() => onRemoveTopic(topic)}
                    >
                      ×
                    </button>
                  )}
                </span>
              ))}
              {topics.length === 0 && (
                <span style={{ fontSize: 12.5, color: 'var(--ws-faint)' }}>
                  General check (up to {LIMITS.MAX_UNFOCUSED_FINDINGS} categories)
                </span>
              )}
              {onAddTopic && remainingTopics.length > 0 && topics.length < LIMITS.MAX_CLOUD_FINDINGS && (
                <button
                  type="button"
                  className="ws-mini-btn"
                  aria-expanded={addingTopic}
                  onClick={() => setAddingTopic((v) => !v)}
                >
                  {addingTopic ? 'Done' : '+ Add topic'}
                </button>
              )}
            </div>
            {addingTopic && onAddTopic && remainingTopics.length > 0 && (
              <div className="ws-wire-topics" style={{ marginTop: 6 }}>
                {remainingTopics.map((topic) => (
                  <button
                    key={topic}
                    type="button"
                    className="ws-mini-btn"
                    onClick={() => {
                      onAddTopic(topic);
                      if (topics.length + 1 >= LIMITS.MAX_CLOUD_FINDINGS) setAddingTopic(false);
                    }}
                  >
                    + {TOPIC_LABELS[topic]}
                  </button>
                ))}
              </div>
            )}
          </div>

          {live && (
            <div>
              <p className="ws-wire-sec-title">Model</p>
              <div className="ws-wire-line">
                <span>
                  {reader.modelLabel}
                  {(!reader.provider || sendsEffort(reader.provider, reader.model)) &&
                    (cloudThinkingForPostCount(snapshot.excerpts.length) === 'high' ? ' · High thinking' : ' · Medium thinking')}
                </span>
                <button type="button" className="ws-mini-btn" onClick={onUseKey}>Change model</button>
              </div>
            </div>
          )}

          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <span className="ws-wire-sec-title" style={{ marginBottom: 0 }}>
                Review text · {bytes.toLocaleString()} bytes
              </span>
              <button
                type="button"
                className="ws-mini-btn"
                aria-expanded={rawOpen}
                onClick={() => setRawOpen((v) => !v)}
              >
                {rawOpen ? 'Hide text' : 'Show text to send'}
              </button>
            </div>
            {rawOpen && <pre className="ws-wire-pre">{rawJson}</pre>}
          </div>

          <div>
            <p className="ws-wire-sec-title">Excluded from this review</p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: '4px 12px', fontSize: 12.5 }}>
              {sealRows
                .filter((r) => r[2])
                .concat(sealRows.filter((r) => !r[2]).slice(0, 2))
                .map(([k, v, active]) => (
                  <div
                    key={k}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      gap: 8,
                      color: active ? 'var(--ws-muted)' : 'var(--ws-faint)',
                    }}
                  >
                    <span>{k}</span>
                    <span>{v}</span>
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
