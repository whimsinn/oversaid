import { useState, type CSSProperties, type RefObject } from 'react';
import { buildCloudReviewPayload, formatCoverageLabel } from '../domain/boundary';
import {
  CLOUD_MODEL_OPTIONS,
  LIMITS,
  REVIEW_TOPICS,
  TOPIC_LABELS,
  type CloudBillingTier,
  type ReviewTopic,
  type PublicSnapshot,
} from '../domain/types';
import { buildCloudReaderUserPrompt, CLOUD_READER_SYSTEM_INSTRUCTION } from '../ai/schemas';
import { formatMonth, type Tile } from './Earlier';
import { renderMarked, type Mark } from './marks';
import { Seal } from './Private';

const TERMS_URL = 'https://ai.google.dev/gemini-api/terms';

/**
 * The one moment words leave the device, asked as a question. A sheet over the desk shows exactly what Gemini
 * would read (the post and each included earlier post, in full), what shapes the reading, and what stays
 * here; then Send or Keep it here. Excerpt toggles and review-focus changes touch only the staged snapshot, so
 * pending local edits are never silently lost.
 */
export function Outgoing({
  headingRef,
  rehearsal,
  retry,
  snapshot,
  visibleKeepOuts,
  tiles,
  marks,
  bytes,
  live,
  cloudDetail,
  billingTier = 'free',
  selectedModel,
  canSend,
  repeat,
  sentCount,
  seal,
  onSelect,
  onSelectAll,
  onRemoveTopic,
  onAddTopic,
  onSelectModel,
  onApprove,
  onCancel,
  onReceipts,
  markOf,
}: {
  headingRef?: RefObject<HTMLHeadingElement | null>;
  rehearsal: boolean;
  retry: boolean;
  snapshot: PublicSnapshot;
  visibleKeepOuts: readonly string[];
  /** Every earlier post that has text, included or not. */
  tiles: readonly Tile[];
  marks: readonly Mark[];
  bytes: number;
  /** False when the cloud reader is not configured: the fictional example is rehearsed instead. */
  live: boolean;
  cloudDetail: string;
  billingTier?: CloudBillingTier;
  selectedModel?: string;
  canSend: boolean;
  /** True when something was already sent this session. */
  repeat: boolean;
  sentCount: number;
  seal: Parameters<typeof Seal>[0];
  /** Undefined on a retry preview of a fixed failed snapshot. */
  onSelect?: (id: string, selected: boolean) => void;
  onSelectAll?: (selected: boolean) => void;
  onRemoveTopic?: (topic: ReviewTopic) => void;
  onAddTopic?: (topic: ReviewTopic) => void;
  onSelectModel?: (modelId: string) => void;
  onApprove: () => void;
  onCancel: () => void;
  onReceipts: () => void;
  /** Each post's colour, the same as its card on the desk. */
  markOf?: (sourceId: string) => string;
}) {
  const [inspect, setInspect] = useState<'none' | 'payload' | 'instructions'>('none');
  const [addingTopic, setAddingTopic] = useState(false);
  const included = tiles.filter((t) => t.selected);
  const left = tiles.filter((t) => !t.selected);
  const activeTopics = snapshot.reviewTopics ?? [];
  const availableTopics = REVIEW_TOPICS.filter((t) => !activeTopics.includes(t));
  const canAddMore = Boolean(onAddTopic && activeTopics.length < LIMITS.MAX_CLOUD_FINDINGS && availableTopics.length > 0);
  const visibleModels = CLOUD_MODEL_OPTIONS.filter((m) => billingTier === 'paid' || m.tier === 'free' || m.id === selectedModel);
  const activeModelOption = visibleModels.find((m) => m.id === selectedModel);
  const sendsToCloud = live || !rehearsal;

  return (
    <div className="approve">
      <div className="approve-scrim" aria-hidden="true" onClick={onCancel} />
      <section className="approve-sheet" role="dialog" aria-modal="true" aria-labelledby="approve-title">
        <header className="approve-head">
          <p className="approve-k">
            {retry ? 'Retry · the exact version from the failed send' : 'Nothing has left this device yet'}
          </p>
          <h1 id="approve-title" ref={headingRef} tabIndex={-1}>
            {sendsToCloud ? 'Send this to Gemini?' : 'Rehearse what Gemini would read?'}
          </h1>
          <p className="approve-sub">
            {sendsToCloud
              ? 'Gemini reads exactly the words below, the way a stranger would, and points to the ones that link your posts.'
              : 'This is a fictional example, so the reading is scripted and nothing is sent.'}
          </p>
          <button type="button" className="quiet approve-x" aria-label="Back to post" onClick={onCancel}>
            Close
          </button>
        </header>

        <div className="approve-body">
          <section className="approve-leaves" aria-label="Will be sent">
            <p className="approve-label">
              <b>{live ? 'Will be sent' : 'Would be sent'}</b>
              <span>version {snapshot.candidateVersion}</span>
              <span>{snapshot.candidateText.length} characters</span>
              <span>{formatCoverageLabel(snapshot.excerpts.length)}</span>
            </p>
            <div className="approve-post" style={markOf ? ({ '--mk': markOf('CANDIDATE') } as CSSProperties) : undefined}>
              <p className="post post-out" data-src="post">
                {renderMarked(snapshot.candidateText, marks)}
              </p>
            </div>
            {visibleKeepOuts.length > 0 && (
              <p className="warn" role="note">
                A phrase you marked to keep out appears in the outgoing text ({visibleKeepOuts.join(', ')}). Review those
                words before approving.
              </p>
            )}
            {repeat && (
              <p className="approve-note">
                Words new since your last send are underlined. That earlier send still counts.{' '}
                <button type="button" className="quiet" onClick={onReceipts}>
                  Sent in this session · {sentCount}
                </button>
              </p>
            )}

            {tiles.length > 0 && (
              <div className="approve-exs">
                <div className="approve-exs-bar">
                  <span>
                    {included.length} of {tiles.length} earlier {tiles.length === 1 ? 'post' : 'posts'} included
                  </span>
                  {onSelectAll && tiles.length > 1 && (
                    <span className="approve-exs-acts">
                      {left.length > 0 && (
                        <button type="button" className="quiet" onClick={() => onSelectAll(true)}>
                          Include all
                        </button>
                      )}
                      {included.length > 0 && (
                        <button type="button" className="quiet" onClick={() => onSelectAll(false)}>
                          Leave all out
                        </button>
                      )}
                    </span>
                  )}
                </div>
                <ol>
                  {included.map((t) => (
                    <li key={t.id} className="approve-ex" style={markOf ? ({ '--mk': markOf(t.sourceId) } as CSSProperties) : undefined}>
                      <p className="approve-ex-head">
                        <i className="ex-dot" aria-hidden="true" />
                        <span>{t.suppliedDate ? formatMonth(t.suppliedDate) : 'Undated'}</span>
                        {onSelect && (
                          <button type="button" className="quiet" onClick={() => onSelect(t.id, false)}>
                            Remove from this send
                          </button>
                        )}
                      </p>
                      <p className="approve-ex-text" data-src={t.sourceId}>
                        {t.text}
                      </p>
                    </li>
                  ))}
                  {left.map((t) => (
                    <li key={t.id} className="approve-ex is-left">
                      <p className="approve-ex-head">
                        <span>{t.suppliedDate ? formatMonth(t.suppliedDate) : 'Undated'} · not sent, stays on this device</span>
                        {onSelect && (
                          <button type="button" className="quiet" onClick={() => onSelect(t.id, true)}>
                            Add back
                          </button>
                        )}
                      </p>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </section>

          <div className="approve-side">
            <section className="approve-group" aria-label="What shapes the reading">
              <p className="approve-group-k">
                <span>Look for</span>
                {canAddMore && (
                  <button type="button" className="quiet" aria-expanded={addingTopic} onClick={() => setAddingTopic((v) => !v)}>
                    {addingTopic ? 'Done' : '+ Add attribute'}
                  </button>
                )}
              </p>
              {activeTopics.length ? (
                <ul className="topic-list">
                  {activeTopics.map((topic) => (
                    <li key={topic}>
                      <b>{TOPIC_LABELS[topic]}</b>
                      {onRemoveTopic && (
                        <button type="button" className="quiet" onClick={() => onRemoveTopic(topic)}>
                          Remove {TOPIC_LABELS[topic].toLowerCase()} hint
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="fine">A general reading. No private topic hint included.</p>
              )}
              {addingTopic && canAddMore && (
                <div className="topic-picker" role="group" aria-label="Add monitored attribute">
                  {availableTopics.map((topic) => (
                    <button
                      key={topic}
                      type="button"
                      className="topic-chip"
                      onClick={() => {
                        onAddTopic!(topic);
                        if (activeTopics.length + 1 >= LIMITS.MAX_CLOUD_FINDINGS) setAddingTopic(false);
                      }}
                    >
                      + {TOPIC_LABELS[topic]}
                    </button>
                  ))}
                </div>
              )}
              {live && onSelectModel && selectedModel && (
                <>
                  <p className="approve-group-k approve-model-k">
                    <span>Reader</span>
                    {activeModelOption && <span className="approve-note-s">{activeModelOption.note}</span>}
                  </p>
                  <div className="model-picker" role="radiogroup" aria-label="Cloud reader model">
                    {visibleModels.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        role="radio"
                        aria-checked={selectedModel === opt.id}
                        className={`topic-chip ${selectedModel === opt.id ? 'is-selected' : ''}`}
                        onClick={() => onSelectModel(opt.id)}
                      >
                        {opt.label}
                      </button>
                    ))}
                    {!activeModelOption && <span className="topic-chip is-selected">{selectedModel}</span>}
                  </div>
                </>
              )}
            </section>

            <section className="approve-group approve-stays">
              <Seal {...seal} />
            </section>

            <section className="approve-group manifest" data-testid="cloud-boundary-preview" aria-label="What Gemini will receive">
              <p className="manifest-line">
                <b>{bytes} bytes</b>
                <button
                  type="button"
                  className="quiet"
                  aria-expanded={inspect === 'payload'}
                  onClick={() => setInspect(inspect === 'payload' ? 'none' : 'payload')}
                >
                  Exact personal content
                </button>
                <button
                  type="button"
                  className="quiet"
                  aria-expanded={inspect === 'instructions'}
                  onClick={() => setInspect(inspect === 'instructions' ? 'none' : 'instructions')}
                >
                  Fixed reading instructions
                </button>
                <a href={TERMS_URL} target="_blank" rel="noreferrer">
                  Google’s data-use terms
                </a>
              </p>
              {inspect !== 'none' && (
                <pre className="manifest-pre">
                  {inspect === 'payload' ? buildCloudReaderUserPrompt(buildCloudReviewPayload(snapshot)) : CLOUD_READER_SYSTEM_INSTRUCTION}
                </pre>
              )}
              <p className={`manifest-terms ${billingTier === 'paid' ? 'out-terms-paid' : ''}`}>
                {billingTier === 'paid'
                  ? 'Paid Gemini API terms apply on this deployment: Google does not use your submitted text or responses to improve its products. Private notes, keep-outs and pins still stay strictly on this device.'
                  : 'Use fictional posts for the free-tier demo. Under Google’s unpaid-service data terms, submitted text and responses may be read by reviewers and used to improve Google products. Keep sensitive, confidential and personal information out of the outgoing text.'}
              </p>
            </section>
          </div>
        </div>

        <footer className="approve-foot">
          {!canSend && <p className="approve-why">{live ? 'Nothing can be sent right now.' : cloudDetail}</p>}
          <button type="button" className="btn" onClick={onCancel}>
            Keep it here
          </button>
          <button type="button" className={`btn btn-primary ${sendsToCloud ? 'btn-cloud' : ''}`} onClick={onApprove} disabled={!canSend}>
            {sendsToCloud ? 'Send to Gemini' : 'Rehearse this reading'}
          </button>
        </footer>
      </section>
    </div>
  );
}
