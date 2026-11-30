import { useMemo, useState } from 'react';
import { buildCloudReaderUserPrompt } from '../ai/schemas';
import { buildCloudReviewPayload, estimateSendChars, fitSendBudget } from '../domain/boundary';
import { localTopicHeading } from '../domain/concerns';
import { formatCompactDate } from '../domain/relevance';
import {
  CLOUD_MODEL_OPTIONS,
  LIMITS,
  REVIEW_TOPICS,
  TOPIC_LABELS,
  type CloudBillingTier,
  type Excerpt,
  type PublicSnapshot,
  type ReviewTopic,
} from '../domain/types';

/** Rows listed before "show all", and per "show more" after that. */
const COLLAPSED_ROWS = 4;
const ROW_PAGE = 200;

/**
 * Inline approval panel inside the m17 workspace box ("Send to Gemini?").
 * Stages the writer's whole archive by default (most relevant first) so the writer excludes posts
 * rather than picking them. Supports search and bulk exclusion, adds posts that did not fit a very
 * large archive's send, and expands "Every word that is sent" for full wire inspection, topic
 * controls, model choice, and the local-only exclusion seal.
 */
export function AskPanel({
  snapshot,
  stagedExcerpts,
  unpickedExcerpts,
  reasonById,
  privateNote,
  visibleKeepOuts,
  bytes,
  live,
  rehearsal,
  retry,
  cloudDetail,
  billingTier,
  selectedModel,
  detailsOpen,
  seal,
  onSetExcerptsSelected,
  onAddUnpicked,
  onRemoveTopic,
  onAddTopic,
  onSelectModel,
}: {
  snapshot: PublicSnapshot;
  stagedExcerpts: readonly Excerpt[];
  unpickedExcerpts: readonly Excerpt[];
  reasonById: Readonly<Record<string, string>>;
  privateNote: string;
  visibleKeepOuts: readonly string[];
  bytes: number;
  live: boolean;
  rehearsal: boolean;
  retry: boolean;
  cloudDetail: string;
  billingTier?: CloudBillingTier;
  selectedModel: string;
  detailsOpen: boolean;
  seal: {
    noteChars: number;
    hasPoint: boolean;
    keepOuts: number;
    pins: number;
    hasLocalWork: boolean;
    versions: number;
    labels: number;
    leftOut: number;
    unpicked: number;
  };
  onSetExcerptsSelected?: (ids: readonly string[], selected: boolean) => void;
  onAddUnpicked?: (excerpt: Excerpt) => void;
  onRemoveTopic?: (topic: ReviewTopic) => void;
  onAddTopic?: (topic: ReviewTopic) => void;
  onSelectModel?: (modelId: string) => void;
}) {
  const [rowLimit, setRowLimit] = useState(COLLAPSED_ROWS);
  const [rowQuery, setRowQuery] = useState('');
  const [pickingMore, setPickingMore] = useState(false);
  const [pickQuery, setPickQuery] = useState('');
  const [addingTopic, setAddingTopic] = useState(false);
  const [rawOpen, setRawOpen] = useState(false);

  const selectedCount = stagedExcerpts.filter((e) => e.selected && e.text.trim().length > 0).length;
  const sentChars = fitSendBudget(stagedExcerpts).chars;
  /** Whether one more post still fits this review's size budget. */
  const fits = (ex: Excerpt) =>
    selectedCount < LIMITS.MAX_EXCERPTS &&
    sentChars + estimateSendChars(ex.text, ex.suppliedDate.trim()) <= LIMITS.MAX_SEND_ARCHIVE_CHARS;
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

  const rowNeedle = rowQuery.trim().toLowerCase();
  const matchingRows = useMemo(
    () =>
      rowNeedle
        ? stagedExcerpts.filter(
            (e) => e.text.toLowerCase().includes(rowNeedle) || e.suppliedDate.toLowerCase().includes(rowNeedle),
          )
        : stagedExcerpts,
    [rowNeedle, stagedExcerpts],
  );
  const shownLimit = rowNeedle ? Math.max(rowLimit, ROW_PAGE) : rowLimit;
  const displayedExcerpts = matchingRows.slice(0, shownLimit);
  const hiddenCount = matchingRows.length - displayedExcerpts.length;
  const matchingIncluded = rowNeedle ? matchingRows.filter((e) => e.selected) : [];
  const canEdit = !retry && Boolean(onSetExcerptsSelected);

  const filteredUnpicked = useMemo(() => {
    if (!pickingMore) return [];
    const q = pickQuery.trim().toLowerCase();
    return unpickedExcerpts
      .filter((e) => !q || e.text.toLowerCase().includes(q) || e.suppliedDate.toLowerCase().includes(q))
      .slice(0, 8);
  }, [pickingMore, pickQuery, unpickedExcerpts]);

  /** Every post the writer has not left out: staged rows (sent or excluded here) plus any that did not fit. */
  const totalLibraryEligible = stagedExcerpts.length + seal.unpicked;
  const canAddMore = unpickedExcerpts.length > 0 && !retry && Boolean(onAddUnpicked);

  const sealRows: Array<[string, string, boolean]> = [
    ['Your private note', seal.noteChars > 0 ? `${seal.noteChars} characters` : 'empty', seal.noteChars > 0],
    ['The point of the post', seal.hasPoint ? 'written' : 'empty', seal.hasPoint],
    ['Phrases that must stay out', String(seal.keepOuts), seal.keepOuts > 0],
    ['Words kept exactly', String(seal.pins), seal.pins > 0],
    ['Earlier posts over the size limit', String(seal.unpicked), seal.unpicked > 0],
    ['Earlier posts you left out', String(seal.leftOut), seal.leftOut > 0],
    ['Your labels for earlier posts', String(seal.labels), seal.labels > 0],
    ['Earlier versions of this post', String(seal.versions), seal.versions > 0],
  ];

  const subtitle = (() => {
    const topicPart = topicPhrase ? `, to look for ${topicPhrase}.` : '.';
    if (selectedCount === 0) return `This post only${topicPart}`;
    const n = selectedCount.toLocaleString();
    let postPart: string;
    if (retry) {
      postPart = `This post and ${n} earlier ${selectedCount === 1 ? 'post' : 'posts'}`;
    } else if (selectedCount < totalLibraryEligible) {
      postPart = `This post and ${n} of ${totalLibraryEligible.toLocaleString()} earlier posts`;
    } else {
      postPart = selectedCount === 1 ? 'This post and your 1 earlier post' : `This post and all ${n} earlier posts`;
    }
    return `${postPart}${topicPart}`;
  })();
  const scopeNote = retry
    ? ''
    : seal.unpicked > 0
      ? `${seal.unpicked.toLocaleString()} more ${seal.unpicked === 1 ? 'post does' : 'posts do'} not fit in one review, so the most relevant go first. Uncheck posts to make room for others.`
      : selectedCount > 0
        ? 'Every earlier post is included. Uncheck any you want left out of this and later checks.'
        : '';

  return (
    <section
      aria-label={live ? 'Send to Gemini?' : rehearsal ? 'Rehearse this reading?' : 'Send to Gemini?'}
      data-testid="cloud-boundary-preview"
    >
      <div className="ws-askh">
        <b>
          {retry
            ? 'Send this exact version to Gemini again?'
            : !live && rehearsal
              ? 'Rehearse with scripted reading?'
              : 'Send to Gemini?'}
        </b>
        <p>{subtitle}</p>
        {scopeNote && <p style={{ fontSize: 12, color: 'var(--ws-faint)', marginTop: 3 }}>{scopeNote}</p>}
        {!live && !rehearsal && (
          <p style={{ color: 'var(--ws-risk)', marginTop: 4 }}>
            Cloud reader unavailable. {cloudDetail}
          </p>
        )}
        {live && billingTier === 'free' && (
          <p style={{ fontSize: 12, color: 'var(--ws-faint)', marginTop: 3 }}>
            Use fictional posts for the free-tier demo. Your private note stays on this device.
          </p>
        )}
      </div>

      {visibleKeepOuts.length > 0 && (
        <p className="ws-ask-warn" role="alert">
          Something you asked to keep out still appears in {visibleKeepOuts.join(' and ')}. Review before sending.
        </p>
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
                  onClick={() =>
                    matchingIncluded.length > 0
                      ? onSetExcerptsSelected?.(matchingIncluded.map((e) => e.id), false)
                      : onSetExcerptsSelected?.(matchingRows.map((e) => e.id), true)
                  }
                >
                  {matchingIncluded.length > 0
                    ? `Leave out ${matchingIncluded.length.toLocaleString()} matching`
                    : `Include ${matchingRows.length.toLocaleString()} matching`}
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
            return (
              <button
                key={ex.id}
                type="button"
                className={`ws-srow ${ex.selected ? '' : 'is-off'}`}
                disabled={!canEdit || blocked}
                title={blocked ? 'Uncheck another post to make room for this one.' : undefined}
                aria-pressed={ex.selected}
                aria-label={
                  ex.selected
                    ? `Remove ${ex.sourceId} from this send`
                    : `Include ${ex.sourceId} in this send`
                }
                onClick={() => onSetExcerptsSelected?.([ex.id], !ex.selected)}
              >
                <span className={`ws-ck ${ex.selected ? 'is-on' : ''}`} aria-hidden="true" />
                <span className="ws-srow-d">{formatCompactDate(ex.suppliedDate, ex.sourceId)}</span>
                <span className="ws-srow-t">{ex.text}</span>
                {reason && <span className="ws-srow-why">{reason}</span>}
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
              Monitored categories sent as generic labels ({topics.length}/{LIMITS.MAX_CLOUD_FINDINGS})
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
                  {addingTopic ? 'Done' : '+ Add attribute'}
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

          {live && onSelectModel && (
            <div>
              <p className="ws-wire-sec-title">Cloud Gemini model</p>
              <div className="ws-wire-models" role="radiogroup" aria-label="Cloud Gemini model">
                {CLOUD_MODEL_OPTIONS.filter((m) => billingTier === 'paid' || m.tier === 'free').map((m) => (
                  <label
                    key={m.id}
                    className={`ws-model-opt ${selectedModel === m.id ? 'is-on' : ''}`}
                    title={m.note}
                  >
                    <input
                      type="radio"
                      name="ws-cloud-model"
                      checked={selectedModel === m.id}
                      onChange={() => onSelectModel(m.id)}
                    />
                    <span>{m.label}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <span className="ws-wire-sec-title" style={{ marginBottom: 0 }}>
                Exact outbound payload · {bytes.toLocaleString()} bytes
              </span>
              <button
                type="button"
                className="ws-mini-btn"
                aria-expanded={rawOpen}
                onClick={() => setRawOpen((v) => !v)}
              >
                Exact personal content
              </button>
            </div>
            {rawOpen && <pre className="ws-wire-pre">{rawJson}</pre>}
          </div>

          <div>
            <p className="ws-wire-sec-title">Excluded — kept strictly on this device</p>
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
