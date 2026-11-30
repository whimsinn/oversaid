import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { ConcernEntry } from '../storage/signInReturn';
import { inferLineTopics, localTopicHeading } from '../domain/concerns';
import { LIMITS, type ExactPin } from '../domain/types';

/**
 * Inline multi-concern private note editor inside the m17 workspace box.
 * Every line stays strictly on this device and maps locally to its monitored category.
 */
export function ConcernsPanel({
  note,
  point,
  keepOuts,
  pins,
  privateCount,
  readback,
  moreOpen,
  entry,
  onToggleMore,
  dispatch,
}: {
  note: string;
  point: string;
  keepOuts: readonly string[];
  pins: readonly ExactPin[];
  privateCount: number;
  readback: string | null;
  moreOpen: boolean;
  entry: RefObject<ConcernEntry | null>;
  onToggleMore: () => void;
  dispatch: (action: any) => void;
}) {
  const [newLine, setNewLine] = useState(entry.current?.newLine ?? '');
  const [newKeepOut, setNewKeepOut] = useState(entry.current?.newKeepOut ?? '');
  useLayoutEffect(() => {
    entry.current = { newLine, newKeepOut };
    return () => { entry.current = null; };
  }, [entry, newLine, newKeepOut]);
  const addInputRef = useRef<HTMLInputElement>(null);

  // Preserve raw un-trimmed lines while editing so spaces and Backspace never fight the cursor.
  const rawLines = note.length > 0 ? note.split(/\r?\n/) : [];
  const allowBareTopic = rawLines.length > 1 || (rawLines[0]?.trim().split(/\s+/).length ?? 0) <= 5;

  const updateLines = (next: string[]) => {
    dispatch({ type: 'SET_PRIVATE_NOTE', text: next.join('\n') });
  };

  const pruneEmptyLines = (linesToClean: string[]) => {
    const cleaned = linesToClean.map((l) => l.trim()).filter((l) => l.length > 0);
    if (cleaned.join('\n') !== note) {
      updateLines(cleaned);
    }
  };

  const commitNewLine = (rawValue: string) => {
    const pieces = rawValue
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (pieces.length === 0) return;
    const existing = rawLines.map((l) => l.trim()).filter(Boolean);
    updateLines([...existing, ...pieces]);
    setNewLine('');
  };

  const addKeepOut = () => {
    const cleaned = newKeepOut.trim();
    if (cleaned.length >= 2) {
      dispatch({ type: 'ADD_KEEP_OUT', phrase: cleaned });
    }
    setNewKeepOut('');
  };

  const constraintCount = keepOuts.length + pins.length + (point.trim() ? 1 : 0);

  return (
    <section aria-label="Only you: stays on this device">
      <div className="ws-hint">
        <span>What would you like to keep private? Add one concern per line.</span>
        {privateCount > LIMITS.MAX_PRIVATE_CONTEXT_CHARS * 0.75 && (
          <span className={`ws-budget-pill ${privateCount > LIMITS.MAX_PRIVATE_CONTEXT_CHARS ? 'is-over' : ''}`}>
            {privateCount}/{LIMITS.MAX_PRIVATE_CONTEXT_CHARS}
          </span>
        )}
      </div>

      {rawLines.map((lineText, idx) => {
        const topics = inferLineTopics(lineText, allowBareTopic);
        const headings = topics.map((t) => localTopicHeading(t, lineText));
        const displayLabel =
          !lineText.trim()
            ? ''
            : headings.length === 0
              ? 'Note'
              : headings.length <= 3
                ? headings.join(' · ')
                : `${headings.slice(0, 2).join(' · ')} +${headings.length - 2}`;
        return (
          <div key={idx} className="ws-lrow">
            <input
              type="text"
              aria-label={idx === 0 ? 'Private concern line 1' : `Private concern line ${idx + 1}`}
              value={lineText}
              onChange={(e) => {
                const next = [...rawLines];
                next[idx] = e.target.value;
                updateLines(next);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  pruneEmptyLines(rawLines);
                  addInputRef.current?.focus();
                }
              }}
              onBlur={() => pruneEmptyLines(rawLines)}
            />
            <span className="ws-lrow-k">{displayLabel}</span>
            <button
              type="button"
              className="ws-lrow-del"
              aria-label={`Remove concern “${lineText.trim() || `line ${idx + 1}`}”`}
              onClick={() => updateLines(rawLines.filter((_, i) => i !== idx).filter((l) => l.trim().length > 0))}
            >
              ×
            </button>
          </div>
        );
      })}

      <div className="ws-lrow is-edit">
        <input
          ref={addInputRef}
          type="text"
          id="private-note"
          aria-label="Anything the editor should know privately?"
          placeholder={
            rawLines.length === 0
              ? "e.g. I don't want my location known (press Enter for each concern)"
              : 'Add another thing to keep private…'
          }
          value={newLine}
          autoFocus
          onChange={(e) => setNewLine(e.target.value)}
          onPaste={(e) => {
            const pasted = e.clipboardData?.getData('text') ?? '';
            if (pasted.includes('\n')) {
              e.preventDefault();
              commitNewLine(newLine ? `${newLine}\n${pasted}` : pasted);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitNewLine(newLine);
            }
          }}
          onBlur={() => {
            if (newLine.trim()) commitNewLine(newLine);
          }}
        />
        <span className="ws-lrow-k">{newLine.trim() ? 'Press Enter' : ''}</span>
        <span />
      </div>

      {readback && readback !== point && (
        <div className="ws-hint">
          <span>The editor understood your point as “{readback}”.</span>
          <button
            type="button"
            className="ws-mini-btn"
            onClick={() => dispatch({ type: 'SET_INTENDED_POINT', text: readback })}
          >
            Use this wording
          </button>
        </div>
      )}

      {(keepOuts.length > 0 || pins.length > 0) && !moreOpen && (
        <div className="ws-wire-topics" style={{ padding: '4px 12px 2px' }}>
          {keepOuts.map((k) => (
            <span key={`ko-${k}`} className="ws-chip">
              <small style={{ color: 'var(--ws-faint)' }}>Stays out</small>
              {k}
              <button
                type="button"
                aria-label={`Stop keeping out “${k}”`}
                onClick={() => dispatch({ type: 'REMOVE_KEEP_OUT', phrase: k })}
              >
                ×
              </button>
            </span>
          ))}
          {pins.map((p) => (
            <span key={p.id} className="ws-chip">
              <small style={{ color: 'var(--ws-faint)' }}>Kept</small>
              {p.text}
              <button
                type="button"
                aria-label={`Release “${p.text}”`}
                onClick={() => dispatch({ type: 'REMOVE_PIN', pinId: p.id })}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}

      <button
        type="button"
        className="ws-adv-toggle"
        aria-expanded={moreOpen}
        onClick={onToggleMore}
      >
        {moreOpen
          ? 'Hide editing instructions'
          : `Editing instructions${constraintCount > 0 ? ` · ${constraintCount} set` : ''}`}
      </button>

      {moreOpen && (
        <div className="ws-adv-box">
          <label className="ws-adv-field">
            <span>The point of the post</span>
            <input
              type="text"
              aria-label="Intended point"
              value={point}
              placeholder="What do you want readers to take away?"
              onChange={(e) => dispatch({ type: 'SET_INTENDED_POINT', text: e.target.value })}
            />
          </label>
          <label className="ws-adv-field">
            <span>A phrase that must stay out</span>
            <input
              type="text"
              aria-label="Add something that must stay out"
              value={newKeepOut}
              placeholder="Type it, then press Enter"
              onChange={(e) => setNewKeepOut(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addKeepOut();
                }
              }}
              onBlur={addKeepOut}
            />
          </label>
          {(keepOuts.length > 0 || pins.length > 0) && (
            <div className="ws-wire-topics">
              {keepOuts.map((k) => (
                <span key={`ko-adv-${k}`} className="ws-chip">
                  <small style={{ color: 'var(--ws-faint)' }}>Stays out</small>
                  {k}
                  <button
                    type="button"
                    aria-label={`Stop keeping out “${k}”`}
                    onClick={() => dispatch({ type: 'REMOVE_KEEP_OUT', phrase: k })}
                  >
                    ×
                  </button>
                </span>
              ))}
              {pins.map((p) => (
                <span key={p.id} className="ws-chip">
                  <small style={{ color: 'var(--ws-faint)' }}>Kept</small>
                  {p.text}
                  <button
                    type="button"
                    aria-label={`Release “${p.text}”`}
                    onClick={() => dispatch({ type: 'REMOVE_PIN', pinId: p.id })}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
          <span style={{ fontSize: 12, color: 'var(--ws-faint)' }}>
            To keep words exactly as written, select them in the post above and choose “Keep these words”.
          </span>
        </div>
      )}
    </section>
  );
}
