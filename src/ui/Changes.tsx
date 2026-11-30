import { useState } from 'react';
import { composeProposal } from './marks';
import { TOPIC_LABELS, type LocalProposal, type ValidatedAtomicEdit } from '../domain/types';
import { REHEARSAL_MODEL } from '../rehearsal';

const OUTCOME: Record<string, string> = {
  proposed_change: 'A proposed change',
  no_change: 'No changes suggested',
  retained_with_limit: 'No further change',
  unresolved_conflict: 'What reveals it is also the point',
};

const CATEGORY: Record<string, string> = {
  remove_clue: 'Removed',
  restore_distinction: 'Newly stated, from what you told the editor',
  soften_specificity: 'Said less precisely',
  preserve_uncertainty: 'Uncertainty kept',
};

function EditSnippet({ edit }: { edit: ValidatedAtomicEdit }) {
  const isAppend = edit.replacementText.startsWith(edit.originalText);
  if (isAppend) {
    const added = edit.replacementText.slice(edit.originalText.length).trim();
    return (
      <span className="note-diff">
        <span className={edit.accepted ? 'diff-new' : 'diff-off'}>+ {added}</span>
      </span>
    );
  }
  return (
    <span className="note-diff">
      <s className="diff-old">{edit.originalText}</s>
      <span className="diff-arrow" aria-hidden="true">
        →
      </span>
      <span className={edit.accepted ? 'diff-new' : 'diff-off'}>{edit.replacementText}</span>
    </span>
  );
}

/**
 * Removed · newly stated · still inferable. Sits beside Copy, because it is what Copy commits to.
 * If the writer declines one or more edits, recompute from the active selection so the summary never
 * claims something was removed when it was restored.
 */
export function Ledger({ proposal }: { proposal: LocalProposal }) {
  const custom = proposal.edits.some((edit) => !edit.accepted || edit.editedByUser);
  const composed = custom ? composeProposal(proposal) : null;
  const s = composed
    ? {
        removed: composed.ghosts.map((g) => `“${g.text}”`),
        newlyStated: composed.marks
          .filter((m) => m.className === 'mk-new')
          .map((m) => `“${composed.text.slice(m.start, m.end)}”`),
        stillInferable: ['This custom selection has not been reassessed.'],
      }
    : proposal.summary;

  const edited = proposal.edits.length > 0;
  const showRemoved = edited || s.removed.length > 0;
  const showNew = edited || s.newlyStated.length > 0;
  const showStill = edited || s.stillInferable.length > 0;
  if (!showRemoved && !showNew && !showStill) return null;

  const cell = (items: readonly string[], empty: string) =>
    items.length ? (
      <ul>
        {items.map((t, index) => (
          <li key={`${index}-${t}`}>{t}</li>
        ))}
      </ul>
    ) : (
      <p className="ledger-empty">{empty}</p>
    );

  const cols = Number(showRemoved) + Number(showNew) + Number(showStill);

  return (
    <section
      className={`ledger out-${proposal.outcome} ${s.removed.length + s.newlyStated.length === 0 ? 'is-thin' : ''} cols-${cols}`}
      aria-label="What changes and what remains"
    >
      <dl className="ledger-grid">
        {showRemoved && (
          <div className="lg-removed">
            <dt>Removed</dt>
            <dd>{cell(s.removed, 'Nothing')}</dd>
          </div>
        )}
        {showNew && (
          <div className="lg-new">
            <dt>Newly stated</dt>
            <dd>{cell(s.newlyStated, 'Nothing new')}</dd>
          </div>
        )}
        {showStill && (
          <div className="lg-still">
            <dt>Still inferable</dt>
            <dd>{cell(s.stillInferable, 'Nothing noted')}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}

/** What the on-device editor concluded, and how much of the post it touched. */
export function Outcome({
  proposal,
  tally = null,
}: {
  proposal: LocalProposal;
  /** Words changed and kept against the version the editor read, when it changed any. */
  tally?: { changed: number; kept: number } | null;
}) {
  const prepTopics = proposal.origin === 'local_preparation' ? (proposal.reviewTopics ?? []) : [];
  const used = proposal.edits.filter((e) => e.accepted).length;
  const heading =
    proposal.origin === 'local_preparation' && proposal.outcome === 'no_change'
      ? 'Ready for review'
      : proposal.outcome === 'proposed_change' && used > 0
        ? `${used === 1 ? 'One change' : `${used} changes`} proposed`
        : OUTCOME[proposal.outcome];
  return (
    <div className="outcome">
      <h2 className="say">{heading}</h2>
      {tally && (
        <p className="tally">
          <b>
            {tally.changed} {tally.changed === 1 ? 'word' : 'words'} changed
          </b>{' '}
          · {tally.kept} kept
        </p>
      )}
      {proposal.outcome === 'no_change' && !proposal.clarificationQuestion && proposal.rejectedEdits.length === 0 && (
        <p className="notes-line">{proposal.origin === 'local_preparation' ? 'Preview the draft and monitored attributes before sending.' : 'The local editor kept your wording.'}</p>
      )}
      {prepTopics.length > 0 && (
        <p className="prep-topics">
          <b>Monitored attributes</b> {prepTopics.map((t) => TOPIC_LABELS[t]).join(' · ')}
        </p>
      )}
      {proposal.conflictExplanation && (
        <>
          <p className="notes-line">{proposal.conflictExplanation}</p>
          <p className="notes-line is-soft">
            You can keep it, ask more broadly, post where these earlier posts are not linked to you, or not post.
          </p>
        </>
      )}
    </div>
  );
}

/** Every result states its source, the version it read and how much history it saw. */
export function Source({ proposal }: { proposal: LocalProposal }) {
  const rehearsal = proposal.observedModel === REHEARSAL_MODEL;
  const localLabel = /WebGPU/i.test(proposal.observedModel)
    ? `${proposal.observedModel.replace(/\s*\(on-device via WebGPU\)/i, '')} · on this device`
    : 'Gemini Nano · on this device';
  return (
    <p className="source">
      {rehearsal ? 'Rehearsal · scripted, no model ran' : localLabel} · version{' '}
      {proposal.snapshot.candidateVersion} · {proposal.coverageLabel}
    </p>
  );
}

/** Each change with its reason, inline wording edit, and a way to undo it in place, plus anything the editor wants to ask. */
export function EditNotes({
  proposal,
  hot,
  onHot,
  onToggle,
  onEditReplacement,
}: {
  proposal: LocalProposal;
  hot: string | null;
  onHot: (id: string | null) => void;
  onToggle: (id: string) => void;
  onEditReplacement?: (id: string, replacementText: string) => void;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftWording, setDraftWording] = useState('');
  const edits = [...proposal.edits].sort((a, b) => a.start - b.start);
  if (
    edits.length === 0 &&
    !proposal.clarificationQuestion &&
    proposal.rejectedEdits.length === 0 &&
    proposal.localObservations.length === 0
  ) {
    return null;
  }
  const wide = typeof window === 'undefined' || window.innerWidth > 640;
  const startEdit = (e: ValidatedAtomicEdit) => {
    setEditingId(e.id);
    setDraftWording(e.replacementText);
  };
  const saveEdit = (id: string) => {
    onEditReplacement?.(id, draftWording);
    setEditingId(null);
  };
  return (
    <details className="notes" aria-label="The editor's changes, one by one" open={wide}>
      <summary>
        {edits.length > 0 ? `${edits.length === 1 ? 'One change' : `${edits.length} changes`}: why, edit, or undo` : 'From the editor'}
      </summary>
      {edits.length > 0 && (
        <ol className="note-list">
          {edits.map((e) => {
            const isEditing = editingId === e.id;
            return (
              <li
                key={e.id}
                className={`${e.accepted ? 'is-on' : 'is-off'} ${hot === e.id ? 'is-hot' : ''}`}
                onMouseEnter={() => onHot(e.id)}
                onMouseLeave={() => onHot(null)}
              >
                <div className="note-copy">
                  {isEditing ? (
                    <form
                      className="note-edit-form"
                      onSubmit={(ev) => {
                        ev.preventDefault();
                        saveEdit(e.id);
                      }}
                    >
                      <label className="sr-only" htmlFor={`edit-wording-${e.id}`}>
                        Custom replacement for “{e.originalText}”
                      </label>
                      <input
                        id={`edit-wording-${e.id}`}
                        type="text"
                        className="note-edit-input"
                        value={draftWording}
                        autoFocus
                        placeholder="Leave blank to remove this phrase"
                        onChange={(ev) => setDraftWording(ev.target.value)}
                        onKeyDown={(ev) => {
                          if (ev.key === 'Escape') setEditingId(null);
                        }}
                      />
                      <button type="submit" className="quiet">
                        Save
                      </button>
                      <button type="button" className="quiet" onClick={() => setEditingId(null)}>
                        Cancel
                      </button>
                    </form>
                  ) : (
                    <EditSnippet edit={e} />
                  )}
                  <p className="note-why">
                    <b>{e.editedByUser ? 'Edited by you' : e.accepted ? CATEGORY[e.category] : 'Suggested, not used'}.</b> {e.rationale}
                  </p>
                </div>
                <div className="note-acts">
                  {onEditReplacement && !isEditing && (
                    <button
                      type="button"
                      className="quiet"
                      onClick={() => startEdit(e)}
                      aria-label={`Edit replacement wording for “${e.originalText}”`}
                    >
                      Edit wording
                    </button>
                  )}
                  <button
                    type="button"
                    className="quiet"
                    onClick={() => {
                      if (isEditing) setEditingId(null);
                      onToggle(e.id);
                    }}
                    aria-label={e.accepted ? `Bring back “${e.originalText}”` : `Use “${e.replacementText}”`}
                  >
                    {e.accepted ? 'Undo this change' : 'Use this change'}
                  </button>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {proposal.clarificationQuestion && (
        <p className="notes-line">
          <b>The editor asks</b> {proposal.clarificationQuestion}
        </p>
      )}
      {proposal.rejectedEdits.length > 0 && (
        <p className="notes-line is-soft">
          {proposal.rejectedEdits.length} suggested {proposal.rejectedEdits.length === 1 ? 'change was' : 'changes were'}{' '}
          set aside: {proposal.rejectedEdits.map((r) => r.reason).join(' ')}
        </p>
      )}
      {proposal.localObservations.map((o) => (
        <p key={o.id} className="notes-line">
          <b>The editor also noticed</b> {o.summary}
        </p>
      ))}
    </details>
  );
}
