import type { ReactNode, RefObject } from 'react';
import { renderMarked, type Ghost, type Mark } from './marks';

/**
 * The post. While writing, a transparent textarea sits exactly over a mirror of the same text,
 * so words can carry marks (which earlier post they share, what a reader quoted, what is kept)
 * inside a native editor. While a proposal with edits is open, the proposal itself is shown:
 * the exact words Copy would copy, with what it took out struck in place.
 */
export function Post({
  text,
  marks,
  textareaRef,
  onChange,
  onBlur,
  onSelect,
  onSubmit,
  onPoint,
  proposal,
  onToggleEdit,
  selectionAction,
}: {
  text: string;
  marks: Mark[];
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  onChange: (text: string) => void;
  onBlur: () => void;
  onSelect: () => void;
  onSubmit: () => void;
  /** The word under the pointer, found through the transparent editor. */
  onPoint?: (el: Element | null) => void;
  proposal: { text: string; marks: Mark[]; ghosts: Ghost[] } | null;
  onToggleEdit?: (editId: string) => void;
  /** Shown cleanly inline when words are selected. */
  selectionAction: ReactNode;
}) {
  return (
    <div className="post-wrap">
      {proposal && (
        <div
          className="post post-proposal"
          data-src="post"
          data-testid="visible-post-preview"
          onClick={(e) => {
            if (!onToggleEdit) return;
            const id = (e.target as HTMLElement).closest('[data-edit]')?.getAttribute('data-edit');
            if (id) onToggleEdit(id);
          }}
          onKeyDown={(e) => {
            if (!onToggleEdit) return;
            if (e.key !== 'Enter' && e.key !== ' ') return;
            const id = (e.target as HTMLElement).closest('[data-edit]')?.getAttribute('data-edit');
            if (id) {
              e.preventDefault();
              onToggleEdit(id);
            }
          }}
        >
          {renderMarked(proposal.text, proposal.marks, proposal.ghosts, {
            interactiveEdits: Boolean(onToggleEdit),
          })}
        </div>
      )}
      <div className="post post-field" hidden={Boolean(proposal)}>
        <div className="post-mirror" data-src={proposal ? undefined : 'post'} aria-hidden="true">
          {renderMarked(text, marks)}
          {'\u200B'}
        </div>
        <textarea
          ref={textareaRef}
          id="draft-text"
          className="post-input"
          aria-label="Draft post text"
          value={text}
          placeholder="Paste the post you want to publish under your alias."
          spellCheck
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          onSelect={onSelect}
          onKeyUp={onSelect}
          onMouseUp={onSelect}
          onTouchEnd={onSelect}
          onMouseMove={(e) => {
            if (!onPoint || typeof document.elementsFromPoint !== 'function') return;
            e.stopPropagation();
            onPoint(document.elementsFromPoint(e.clientX, e.clientY).find((el) => el.hasAttribute('data-wk')) ?? null);
          }}
          onMouseOver={(e) => e.stopPropagation()}
          onMouseLeave={() => onPoint?.(null)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              e.stopPropagation();
              if (!e.repeat && !e.nativeEvent.isComposing) onSubmit();
            }
          }}
        />
      </div>
      {selectionAction && !proposal && <div className="post-sel">{selectionAction}</div>}
    </div>
  );
}
