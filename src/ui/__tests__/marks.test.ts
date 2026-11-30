import { isValidElement } from 'react';
import { describe, expect, it } from 'vitest';
import { diffChunks, renderMarked } from '../marks';

describe('diffChunks', () => {
  it('folds short unchanged runs between changes into one readable replacement', () => {
    const before = 'asked me to handle a report in a way that made me uneasy.';
    const after = 'asked me to confirm in writing that a required check was completed. It made me uneasy.';
    const chunks = diffChunks(before, after);
    const changes = chunks.filter((c) => c.kind === 'change');
    expect(changes).toHaveLength(1);
    expect(changes[0]!.removed).toContain('handle a report');
    expect(changes[0]!.added).toContain('confirm in writing');
  });

  it('always reconstructs both texts exactly', () => {
    const before = 'During my Sunday shift, my manager asked me. How can I push back?';
    const after = 'My manager asked me. How can I push back without a fight?';
    const chunks = diffChunks(before, after);
    expect(chunks.map((c) => c.added).join('')).toBe(after);
    expect(chunks.map((c) => c.removed).join('')).toBe(before);
  });

  it('keeps keyboard button semantics and tooltips on m17 ws-mk-chg accepted edits', () => {
    const nodes = renderMarked(
      'Waiting at the transit stop.',
      [{ start: 11, end: 27, className: 'ws-mk-chg', edit: 'e1' }],
      [],
      { interactiveEdits: true },
    );
    const interactive = nodes.find(
      (n): n is React.ReactElement<Record<string, unknown>> =>
        isValidElement(n) && (n.props as Record<string, unknown>)['data-edit'] === 'e1',
    );
    expect(interactive).toBeDefined();
    expect(interactive!.props.tabIndex).toBe(0);
    expect(interactive!.props.role).toBe('button');
    expect(String(interactive!.props['aria-label'])).toContain('Toggle off proposed edit');
    expect(String(interactive!.props.title)).toContain('Click or press Enter');
  });
});
