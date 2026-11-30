import { useState } from 'react';
import type { ExactPin } from '../domain/types';
import { LIMITS } from '../domain/types';

/**
 * Only you. Stable "Private note" knot title across closed, folded, and open states.
 * Active keep-outs and pinned phrases stay visible as quiet inline chips even when the full
 * constraint editor is collapsed, so the writer always sees what guards are in effect.
 */
export function PrivateZone({
  note,
  point,
  keepOuts,
  pins,
  privateCount,
  readback,
  open,
  onOpen,
  folded,
  onToggleFold,
  more,
  onMore,
  dispatch,
}: {
  note: string;
  point: string;
  keepOuts: readonly string[];
  pins: readonly ExactPin[];
  privateCount: number;
  readback: string | null;
  /** Opened by the writer. It also opens by itself once it holds something. */
  open: boolean;
  onOpen: (open: boolean) => void;
  /** Shown as one line when folded. */
  folded: boolean;
  onToggleFold: () => void;
  more: boolean;
  onMore: (open: boolean) => void;
  dispatch: (a: any) => void;
}) {
  const [keepOut, setKeepOut] = useState('');
  const addKeepOut = () => {
    if (keepOut.trim().length >= 2) dispatch({ type: 'ADD_KEEP_OUT', phrase: keepOut.trim() });
    setKeepOut('');
  };

  const used = note.length > 0 || point.length > 0 || keepOuts.length > 0 || pins.length > 0 || readback !== null;
  if (!open && !used) {
    return (
      <section className="knot knot-private" aria-label="Only you: stays on this device">
        <button type="button" className="knot-open" onClick={() => onOpen(true)}>
          <span className="knot-title">
            Private note<span className="knot-sign" aria-hidden="true">+</span>
          </span>
          <span className="knot-sub">Anything the editor should know privately?</span>
        </button>
        <p className="knot-state knot-state-private">Never leaves this device</p>
      </section>
    );
  }

  if (folded) {
    return (
      <section className="knot knot-private is-on is-folded" aria-label="Only you: stays on this device">
        <button type="button" className="knot-open" aria-expanded={false} onClick={onToggleFold}>
          <span className="knot-title">
            Private note<span className="knot-sign" aria-hidden="true">+</span>
          </span>
        </button>
        <p className="knot-state knot-state-private">Never leaves this device</p>
      </section>
    );
  }

  const constraintCount = keepOuts.length + pins.length + (point ? 1 : 0);

  const chipList = (keepOuts.length > 0 || pins.length > 0) && (
    <ul className="chips">
      {keepOuts.map((k) => (
        <li key={`o-${k}`} className="chip chip-out">
          <small>Stays out</small>
          <span>{k}</span>
          <button
            type="button"
            aria-label={`Stop keeping out “${k}”`}
            onClick={() => dispatch({ type: 'REMOVE_KEEP_OUT', phrase: k })}
          >
            ×
          </button>
        </li>
      ))}
      {pins.map((p) => (
        <li key={p.id} className="chip chip-pin">
          <small>Kept exactly</small>
          <span>{p.text}</span>
          <button type="button" aria-label={`Release “${p.text}”`} onClick={() => dispatch({ type: 'REMOVE_PIN', pinId: p.id })}>
            ×
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <section className="knot knot-private is-on" aria-label="Only you: stays on this device">
      <header className="knot-head">
        <button
          type="button"
          className="knot-collapse"
          aria-expanded={true}
          onClick={() => (used ? onToggleFold() : onOpen(false))}
        >
          <h2 className="knot-title">
            Private note<span className="knot-sign" aria-hidden="true">−</span>
          </h2>
        </button>
        <p className="knot-state knot-state-private">Never leaves this device</p>
      </header>

      <label className="pv-note" htmlFor="private-note">
        <span className="pv-prompt">Anything the editor should know privately?</span>
        <textarea
          autoFocus={open && !used}
          id="private-note"
          aria-label="Anything the editor should know privately?"
          value={note}
          rows={2}
          placeholder="What really happened, what you need from readers, what must never be guessed. Optional."
          onChange={(e) => dispatch({ type: 'SET_PRIVATE_NOTE', text: e.target.value })}
        />
        {privateCount > LIMITS.MAX_PRIVATE_CONTEXT_CHARS * 0.8 && (
          <span className={privateCount > LIMITS.MAX_PRIVATE_CONTEXT_CHARS ? 'pv-count is-over' : 'pv-count'}>
            {privateCount}/{LIMITS.MAX_PRIVATE_CONTEXT_CHARS} private characters
          </span>
        )}
      </label>

      {readback && readback !== point && (
        <p className="readback">
          <span className="pv-k">The editor took your point to be</span>
          <span>
            {readback}{' '}
            <button type="button" className="quiet" onClick={() => dispatch({ type: 'SET_INTENDED_POINT', text: readback })}>
              Use this wording
            </button>
          </span>
        </p>
      )}

      {!more && chipList && <div className="pv-inline-chips">{chipList}</div>}

      <button type="button" className="quiet pv-toggle" aria-expanded={more} onClick={() => onMore(!more)}>
        {more
          ? 'Hide the point and keep-outs'
          : `The point, and what to keep out${constraintCount > 0 ? ` · ${constraintCount} set` : ''}`}
      </button>

      {more && (
        <div className="pv-more">
          <label className="pv-row">
            <span className="pv-k">The point of the post</span>
            <textarea
              aria-label="Intended point"
              rows={2}
              value={point}
              placeholder="Ask for advice · find solidarity · just say it"
              onChange={(e) => dispatch({ type: 'SET_INTENDED_POINT', text: e.target.value.replace(/\n/g, ' ') })}
            />
          </label>
          <label className="pv-row">
            <span className="pv-k">A phrase that must stay out</span>
            <input
              aria-label="Add something that must stay out"
              value={keepOut}
              placeholder="Type it, then press Enter"
              onChange={(e) => setKeepOut(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addKeepOut();
                }
              }}
              onBlur={addKeepOut}
            />
          </label>
          {chipList}
          <p className="pv-hint">To keep words exactly as written, select them in the post and choose “Keep these words”.</p>
        </div>
      )}
    </section>
  );
}

/**
 * In the outgoing preview: exactly what stays behind, on its own quiet thread.
 * Active (non-zero) protections float to the top so the writer scans what is shielded first.
 */
export function Seal({
  noteChars,
  hasPoint,
  keepOuts,
  pins,
  hasLocalWork,
  versions,
  labels,
  leftOut,
}: {
  noteChars: number;
  hasPoint: boolean;
  keepOuts: number;
  pins: number;
  hasLocalWork: boolean;
  versions: number;
  labels: number;
  leftOut: number;
}) {
  const rows: [string, string, boolean][] = [
    ['Your private note', noteChars > 0 ? `${noteChars} characters` : 'empty', noteChars > 0],
    ['The point of the post', hasPoint ? 'written' : 'empty', hasPoint],
    ['Phrases that must stay out', String(keepOuts), keepOuts > 0],
    ['Words kept exactly', String(pins), pins > 0],
    ['The editor’s suggestions', hasLocalWork ? 'present' : 'none', hasLocalWork],
    ['Earlier versions of this post', String(versions), versions > 0],
    ['Earlier posts you left out', String(leftOut), leftOut > 0],
    ['Your labels for earlier posts', String(labels), labels > 0],
  ];
  const activeRows = rows.filter((r) => r[2]);
  const emptyRows = rows.filter((r) => !r[2]);
  const orderedRows = [...activeRows, ...emptyRows];
  const firstEmptyIdx = activeRows.length > 0 && emptyRows.length > 0 ? activeRows.length : -1;

  const held: string[] = [];
  if (noteChars > 0) held.push('private note');
  if (hasPoint) held.push('point');
  if (keepOuts > 0) held.push(`${keepOuts} keep-out${keepOuts === 1 ? '' : 's'}`);
  if (pins > 0) held.push(`${pins} pin${pins === 1 ? '' : 's'}`);
  if (leftOut > 0) held.push(`${leftOut} left out`);

  const wide = typeof window === 'undefined' || window.innerWidth >= 960;
  return (
    <details className="seal" aria-label="Excluded from this send" open={wide}>
      <summary className="seal-title">
        <span>Excluded — kept strictly on this device</span>
        {held.length > 0 && <small className="seal-brief">{held.join(' · ')}</small>}
      </summary>
      <dl className="seal-list">
        {orderedRows.map(([k, v, active], idx) => (
          <div
            key={k}
            className={`${active ? 'is-active' : ''} ${idx === firstEmptyIdx ? 'is-group-break' : ''}`.trim() || undefined}
          >
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <p className="seal-caveat">
        Gemini can still infer things from the words that are sent. Approving controls what leaves; it does not make
        the post anonymous.
      </p>
    </details>
  );
}
