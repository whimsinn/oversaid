import { useState, type CSSProperties } from 'react';
import type { Excerpt } from '../domain/types';
import { LIMITS } from '../domain/types';
import { renderMarked, sharedWordMarks, type Mark } from './marks';

export function formatMonth(d: string): string {
  const m = d.match(/^(\d{4})-(\d{2})/);
  if (!m) return d;
  const month = new Date(Number(m[1]), Number(m[2]) - 1, 1).toLocaleString('en', { month: 'short' });
  return `${month} ${m[1]}`;
}

export interface Tile {
  id: string;
  sourceId: string;
  text: string;
  suppliedDate: string;
  localLabel: string;
  selected: boolean;
  /** Position among the writer's earlier posts. */
  slot: number;
}

export function tilesOf(excerpts: readonly Excerpt[]): Tile[] {
  return excerpts.map((e, slot) => ({ ...e, slot }));
}

/**
 * What is already public: each earlier post as a card on the desk, with its date, its colour and a switch for
 * whether readings may see it. Nothing here is read by a model unless it is included, and nothing is sent
 * unless it is included and the send is approved.
 */
export function Earlier({
  tiles,
  postText,
  citeMarks,
  coverage,
  hotSourceId = null,
  onHotSource,
  dispatch,
  markOf,
}: {
  tiles: readonly Tile[];
  postText: string;
  citeMarks: Record<string, Mark[]>;
  /** "No earlier posts included." and its siblings: how much history a review would see. */
  coverage: string;
  /** Highlighted earlier post sourceId. */
  hotSourceId?: string | null;
  onHotSource?: (sourceId: string | null) => void;
  dispatch: (a: any) => void;
  /** Each earlier post's colour, the same everywhere on the desk. */
  markOf?: (sourceId: string) => string;
}) {
  const [editing, setEditing] = useState<ReadonlySet<string>>(new Set());
  const edit = (id: string, on: boolean) =>
    setEditing((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const free = LIMITS.MAX_EXCERPTS - tiles.length;
  const add = () => dispatch({ type: 'ADD_EXCERPT' });
  const withText = tiles.filter((t) => t.text.trim());
  const anyOut = withText.some((t) => !t.selected);

  return (
    <section className="col-public" aria-label="In public: what others can read">
      <header className="col-head">
        <h2 className="col-k">Already posted</h2>
      </header>

      {tiles.length === 0 ? (
        <button type="button" className="card-add is-first" aria-label="Add an earlier post" onClick={add}>
          <span>
            <b>+ Add something you already posted</b>
            <small>under the same name. Read together with your new post, it shows what a stranger could join.</small>
          </span>
        </button>
      ) : null}
      {tiles.length === 0 && <p className="col-note">{coverage}</p>}
      {tiles.length > 0 && (
        <>
          <ol className="exs">
            {tiles.map((t) => {
              const hasText = t.text.trim().length > 0;
              const isIn = t.selected && hasText;
              const isEditing = editing.has(t.id) || !hasText;
              const shared = hasText ? sharedWordMarks(t.text, [postText], isIn ? 'mk-shared' : 'mk-out') : [];
              return (
                <li
                  key={t.id}
                  className={`ex ${isIn ? 'is-in' : 'is-out'} ${isEditing ? 'is-editing' : ''} ${hotSourceId === t.sourceId ? 'is-ring-hot' : ''}`}
                  style={markOf && hasText ? ({ '--mk': markOf(t.sourceId) } as CSSProperties) : undefined}
                  onMouseEnter={isIn && onHotSource ? () => onHotSource(t.sourceId) : undefined}
                  onMouseLeave={onHotSource ? () => onHotSource(null) : undefined}
                >
                  <div className="ex-top">
                    <p className="ex-meta">
                      <i className="ex-dot" aria-hidden="true" />
                      <span>{t.suppliedDate ? formatMonth(t.suppliedDate) : 'Undated'}</span>
                    </p>
                    {hasText && (
                      <span className="ex-tools">
                        {!isEditing && (
                          <button type="button" className="ex-edit-link" aria-label={`Edit ${t.sourceId}`} onClick={() => edit(t.id, true)}>
                            Edit
                          </button>
                        )}
                        <button
                          type="button"
                          className="switch"
                          role="switch"
                          aria-checked={t.selected}
                          aria-label={`Include ${t.sourceId} in reviews`}
                          title={t.selected ? 'Included: readings may see this post.' : 'Left out: no reading sees this post.'}
                          onClick={() => dispatch({ type: 'UPDATE_EXCERPT', id: t.id, patch: { selected: !t.selected } })}
                        >
                          <span className="switch-box" aria-hidden="true" />
                          <span className="switch-text">{t.selected ? 'Included' : 'Left out'}</span>
                        </button>
                      </span>
                    )}
                  </div>

                  {isEditing ? (
                    <div className="ex-edit">
                      <textarea
                        aria-label={`Text of earlier post ${t.sourceId}`}
                        placeholder="Paste something you already posted under this alias."
                        value={t.text}
                        autoFocus
                        onChange={(e) => {
                          edit(t.id, true);
                          dispatch({ type: 'UPDATE_EXCERPT', id: t.id, patch: { text: e.target.value } });
                        }}
                      />
                      <div className="ex-fields">
                        <label>
                          <span>Posted</span>
                          <input
                            type="month"
                            aria-label={`Publication date of ${t.sourceId}`}
                            value={t.suppliedDate}
                            onChange={(e) => dispatch({ type: 'UPDATE_EXCERPT', id: t.id, patch: { suppliedDate: e.target.value } })}
                          />
                        </label>
                        <label>
                          <span>Your label, never sent</span>
                          <input
                            aria-label={`Private label for ${t.sourceId}`}
                            value={t.localLabel}
                            onChange={(e) => dispatch({ type: 'UPDATE_EXCERPT', id: t.id, patch: { localLabel: e.target.value } })}
                          />
                        </label>
                      </div>
                      {t.text.length > LIMITS.MAX_EXCERPT_CHARS && (
                        <p className="warn">
                          {t.text.length}/{LIMITS.MAX_EXCERPT_CHARS} characters. Shorten it; nothing is cut silently.
                        </p>
                      )}
                      <div className="ex-edit-acts">
                        {!hasText && (
                          <button
                            type="button"
                            className="switch"
                            role="switch"
                            aria-checked={t.selected}
                            aria-label={`Include ${t.sourceId} in reviews`}
                            onClick={() => dispatch({ type: 'UPDATE_EXCERPT', id: t.id, patch: { selected: !t.selected } })}
                          >
                            <span className="switch-box" aria-hidden="true" />
                            <span className="switch-text">{t.selected ? 'Included' : 'Left out'}</span>
                          </button>
                        )}
                        <button type="button" className="quiet" onClick={() => dispatch({ type: 'REMOVE_EXCERPT', id: t.id })}>
                          Remove
                        </button>
                        {hasText && (
                          <button type="button" className="btn btn-s ex-done" onClick={() => edit(t.id, false)}>
                            Done
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <p className="ex-text" data-src={t.sourceId}>
                      {renderMarked(t.text, [...shared, ...(citeMarks[t.sourceId] ?? [])])}
                    </p>
                  )}
                </li>
              );
            })}
          </ol>

          <p className="col-note">{coverage}</p>
          <div className="col-foot">
            {free > 0 && (
              <button type="button" className="card-add" aria-label="Add another earlier post" onClick={add}>
                <span>+ Add another</span>
              </button>
            )}
            {withText.length > 1 && (
              <button
                type="button"
                className="quiet"
                onClick={() => {
                  for (const t of withText) {
                    if (t.selected !== anyOut) dispatch({ type: 'UPDATE_EXCERPT', id: t.id, patch: { selected: anyOut } });
                  }
                }}
              >
                {anyOut ? 'Include all' : 'Leave all out'}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
