import { useEffect, useState, type CSSProperties, type RefObject } from 'react';

/**
 * The threads a stranger would pull. Wherever an outside reader joined a phrase in an earlier post to a phrase
 * in this post, a line runs from that earlier post's card to the line of the post where the phrase sits, in
 * the earlier post's colour. Words the two simply share are joined by a faint dotted line, live as you type.
 *
 * Read straight from the page: every phrase is a marked span (`data-cite` for a reader's quote, `data-wk` for
 * a shared word), every card carries its post's colour in `--mk`. Text is never crossed: lines run in the
 * gutter between the cards and end at the card's edge, level with the phrase.
 */

interface Line {
  key: string;
  d: string;
  a: [number, number];
  b: [number, number];
  kind: 'quoted' | 'shared';
  color: string;
  cut: boolean;
  finding: string | null;
}

const MAX_SHARED = 10;

function centre(el: Element, board: DOMRect): number {
  const r = el.getClientRects()[0] ?? el.getBoundingClientRect();
  return r.top + r.height / 2 - board.top;
}

function measure(board: HTMLElement): Line[] {
  const box = board.getBoundingClientRect();
  if (box.width === 0) return [];
  const post = board.querySelector<HTMLElement>('.post-card');
  if (!post) return [];
  const postLeft = post.getBoundingClientRect().left - box.left;
  const target = board.querySelector<HTMLElement>('.post-card [data-src="post"]');
  if (!target) return [];
  const lines: Line[] = [];
  const path = (sx: number, sy: number, ex: number, ey: number) => {
    const dx = Math.max(24, (ex - sx) * 0.55);
    return `M${sx.toFixed(1)} ${sy.toFixed(1)} C${(sx + dx).toFixed(1)} ${sy.toFixed(1)} ${(ex - dx).toFixed(1)} ${ey.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`;
  };

  for (const card of board.querySelectorAll<HTMLElement>('.ex.is-in')) {
    const text = card.querySelector<HTMLElement>('.ex-text');
    if (!text) continue;
    const r = card.getBoundingClientRect();
    const sx = r.right - box.left;
    const color = getComputedStyle(card).getPropertyValue('--mk').trim() || 'var(--quoted)';

    // A reader's joins: every quoted phrase in this card, to the same finding's phrase in the post.
    const done = new Set<string>();
    for (const span of text.querySelectorAll<HTMLElement>('[data-cite]')) {
      for (const id of (span.dataset.cite ?? '').split(/\s+/).filter(Boolean)) {
        if (done.has(id)) continue;
        done.add(id);
        let end: Element | null = target.querySelector(`[data-cite~="${CSS.escape(id)}"]`);
        let cut = false;
        if (!end) {
          // The editor took this post's words out: the thread ends, dashed, at the edit that replaced them.
          end = target.querySelector('[data-edit]');
          cut = Boolean(end);
        }
        if (!end) continue;
        const sy = centre(span, box);
        const ey = centre(end, box);
        lines.push({ key: `q-${text.dataset.src}-${id}`, d: path(sx, sy, postLeft, ey), a: [sx, sy], b: [postLeft, ey], kind: 'quoted', color, cut, finding: id });
      }
    }

    // Shared words: faint, and only the first few, so the gutter never fills with noise.
    const seen = new Set<string>();
    for (const span of text.querySelectorAll<HTMLElement>('[data-wk]')) {
      const wk = span.dataset.wk!;
      if (seen.has(wk) || lines.filter((l) => l.kind === 'shared').length >= MAX_SHARED) continue;
      seen.add(wk);
      if (span.closest('[data-cite]') || span.hasAttribute('data-cite')) continue;
      const end = target.querySelector(`[data-wk="${CSS.escape(wk)}"]`);
      if (!end) continue;
      const sy = centre(span, box);
      const ey = centre(end, box);
      lines.push({ key: `w-${text.dataset.src}-${wk}`, d: path(sx, sy, postLeft, ey), a: [sx, sy], b: [postLeft, ey], kind: 'shared', color, cut: false, finding: null });
    }
  }
  return lines;
}

export function Links({ boardRef, hot = null }: { boardRef: RefObject<HTMLElement | null>; hot?: string | null }) {
  const [lines, setLines] = useState<Line[]>([]);
  const [size, setSize] = useState<[number, number]>([0, 0]);

  // After mount, once the desk's ref is attached (a child's layout effect runs before its parent's ref is set).
  useEffect(() => {
    const board = boardRef.current;
    if (!board || typeof CSS === 'undefined' || typeof CSS.escape !== 'function') return;
    let frame = 0;
    const run = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        setLines(measure(board));
        setSize([board.scrollWidth, board.scrollHeight]);
      });
    };
    run();
    const watched = board.querySelectorAll('.col-public, .col-post');
    const mo = new MutationObserver(run);
    watched.forEach((el) => mo.observe(el, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'data-cite', 'data-wk'] }));
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(run) : null;
    ro?.observe(board);
    watched.forEach((el) => ro?.observe(el));
    window.addEventListener('resize', run);
    document.fonts?.ready.then(run);
    return () => {
      cancelAnimationFrame(frame);
      mo.disconnect();
      ro?.disconnect();
      window.removeEventListener('resize', run);
    };
  }, [boardRef]);

  if (lines.length === 0) return null;
  return (
    <svg className="links" width={size[0]} height={size[1]} aria-hidden="true">
      {lines.map((l) => (
        <g
          key={l.key}
          className={`link is-${l.kind} ${l.cut ? 'is-cut' : ''} ${hot && l.finding === hot ? 'is-hot' : ''} ${hot && l.finding !== hot ? 'is-dim' : ''}`}
          style={{ '--c': l.color } as CSSProperties}
        >
          <path d={l.d} pathLength={l.kind === 'quoted' && !l.cut ? 1 : undefined} />
          {[l.a, l.b].map(([x, y], i) => {
            const h = l.kind === 'quoted' ? 2.6 : 1.6;
            return <rect key={i} className={i ? 'node is-end' : 'node'} x={x - h} y={y - h} width={h * 2} height={h * 2} transform={`rotate(45 ${x} ${y})`} />;
          })}
        </g>
      ))}
    </svg>
  );
}
