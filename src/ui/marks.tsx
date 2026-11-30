import type { ReactNode } from 'react';
import { words } from '../domain/concordance';
import { computeWordDiff } from '../domain/boundary';
import type { LocalProposal } from '../domain/types';

/** A styled range over a piece of text. Marks never change the text: only colour and decoration. */
export interface Mark {
  start: number;
  end: number;
  className?: string;
  /** Shared-word key, used to draw a trace to the same word in an earlier post. */
  wordKey?: string;
  /** Finding ids whose quoted evidence covers this range. */
  cite?: string;
  /** Proposal edit id, so clicking or activating the words can toggle that edit. */
  edit?: string;
}

/** Words taken out by an accepted edit. Shown in place, but never part of the text itself. */
export interface Ghost {
  at: number;
  text: string;
  edit: string;
}

const STOP = new Set(
  'a an and are as at be been but by can could did do does for from had has have he her him his how i if in into is it its me my of on one or our should so some that the their them then there they this those to us was we were what when which who will with would you your just like about still not even'.split(
    ' ',
  ),
);

/** Words in `text` that also occur in any of `others`, as marks keyed by normalized word. */
export function sharedWordMarks(text: string, others: readonly string[], className = 'mk-shared'): Mark[] {
  const otherKeys = new Set<string>();
  for (const o of others) for (const w of words(o)) otherKeys.add(w.key);
  return words(text)
    .filter((w) => w.key.length > 2 && !STOP.has(w.key) && otherKeys.has(w.key))
    .map((w) => ({ start: w.start, end: w.end, className, wordKey: w.key }));
}

export function phraseMarks(text: string, phrase: string, extra: Omit<Mark, 'start' | 'end'>): Mark[] {
  if (!phrase) return [];
  const out: Mark[] = [];
  const hay = text.toLowerCase();
  const needle = phrase.toLowerCase();
  let i = hay.indexOf(needle);
  while (i !== -1) {
    out.push({ start: i, end: i + phrase.length, ...extra });
    i = hay.indexOf(needle, i + Math.max(1, phrase.length));
  }
  return out;
}

interface Chunk {
  kind: 'equal' | 'change';
  removed: string;
  added: string;
}

/**
 * A readable diff: word-level, but short runs of unchanged words caught between two changes are
 * folded into one change, so a rewritten clause reads as one replacement instead of confetti.
 */
export function diffChunks(before: string, after: string): Chunk[] {
  const segs = computeWordDiff(before, after);
  const raw: Chunk[] = [];
  for (const seg of segs) {
    const kind = seg.kind === 'equal' ? 'equal' : 'change';
    const last = raw[raw.length - 1];
    const piece = { removed: seg.kind === 'added' ? '' : seg.text, added: seg.kind === 'removed' ? '' : seg.text };
    if (last && last.kind === kind) {
      last.removed += piece.removed;
      last.added += piece.added;
    } else raw.push({ kind, ...piece });
  }
  const wordsIn = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;
  const out: Chunk[] = [];
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]!;
    const between = i > 0 && i < raw.length - 1;
    const last = out[out.length - 1];
    if (c.kind === 'equal' && between && wordsIn(c.added) < 3 && last?.kind === 'change') {
      last.removed += c.removed;
      last.added += c.added;
      continue;
    }
    if (c.kind === 'change' && last?.kind === 'change') {
      last.removed += c.removed;
      last.added += c.added;
      continue;
    }
    out.push({ ...c });
  }
  return out;
}

const isWordChar = (ch: string | undefined) => ch !== undefined && /[\p{L}\p{N}]/u.test(ch);

/** Split a change into what both sides start with, what really differs, and what both end with, at word edges. */
function trimShared(c: Chunk): [string, Chunk, string] {
  const a = c.removed;
  const b = c.added;
  const edge = (s: string, i: number) => !(isWordChar(s[i - 1]) && isWordChar(s[i]));
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  while (p > 0 && !(edge(a, p) && edge(b, p))) p--;
  let q = 0;
  while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
  while (q > 0 && !(edge(a, a.length - q) && edge(b, b.length - q))) q--;
  return [
    b.slice(0, p),
    { kind: 'change', removed: a.slice(p, a.length - q), added: b.slice(p, b.length - q) },
    b.slice(b.length - q),
  ];
}

/**
 * The visible proposal: the exact text that Copy would copy, the regions each edit occupies in it,
 * the words each accepted edit newly states, and where the words it took out used to be.
 */
export function composeProposal(p: LocalProposal) {
  const base = p.snapshot.candidateText;
  const edits = [...p.edits].sort((a, b) => a.start - b.start);
  let text = '';
  let cursor = 0;
  const marks: Mark[] = [];
  const ghosts: Ghost[] = [];
  for (const e of edits) {
    text += base.slice(cursor, e.start);
    const start = text.length;
    if (e.accepted) {
      for (const raw of diffChunks(e.originalText, e.replacementText)) {
        if (raw.kind === 'equal') {
          text += raw.added;
          continue;
        }
        // "fixed?" -> "fixed, or ...?" keeps "fixed" and "?": only what is really new is marked as new.
        const [head, c, tail] = trimShared(raw);
        text += head;
        if (!c.removed && !c.added) {
          text += tail;
          continue;
        }
        if (c.removed.trim()) ghosts.push({ at: text.length + (c.added.length - c.added.trimStart().length), text: c.removed.trim(), edit: e.id });
        const s = text.length;
        text += c.added;
        if (c.added.trim()) {
          const lead = c.added.length - c.added.trimStart().length;
          const trail = c.added.length - c.added.trimEnd().length;
          marks.push({ start: s + lead, end: text.length - trail, className: 'mk-new', edit: e.id });
        }
        text += tail;
      }
      marks.push({ start, end: text.length, className: 'mk-edit', edit: e.id });
    } else {
      text += e.originalText;
      marks.push({ start, end: text.length, className: 'mk-declined', edit: e.id });
    }
    cursor = e.end;
  }
  text += base.slice(cursor);
  return { text, marks, ghosts };
}

/** Split text at every mark boundary and wrap each piece in a span carrying all its marks. */
export function renderMarked(
  text: string,
  marks: readonly Mark[],
  ghosts: readonly Ghost[] = [],
  options?: { interactiveEdits?: boolean },
): ReactNode[] {
  if (marks.length === 0 && ghosts.length === 0) return [text];
  const interactiveEdits = options?.interactiveEdits ?? false;
  const cuts = new Set<number>([0, text.length]);
  for (const m of marks) {
    cuts.add(Math.max(0, Math.min(text.length, m.start)));
    cuts.add(Math.max(0, Math.min(text.length, m.end)));
  }
  for (const g of ghosts) cuts.add(Math.max(0, Math.min(text.length, g.at)));
  const points = [...cuts].sort((a, b) => a - b);
  const out: ReactNode[] = [];
  const focusedEdits = new Set<string>();
  const emitGhosts = (at: number) => {
    for (const g of ghosts) {
      if (g.at !== at) continue;
      out.push(
        <span key={`g-${g.edit}-${at}-${g.text}`} className="ghost" data-edit={g.edit} data-text={g.text} aria-hidden="true" />,
      );
    }
  };
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    emitGhosts(a);
    const piece = text.slice(a, b);
    const covering = marks.filter((m) => m.start <= a && m.end >= b && m.end > m.start);
    if (covering.length === 0) {
      out.push(piece);
      continue;
    }
    const cls = [...new Set(covering.map((m) => m.className).filter(Boolean))].join(' ');
    const wk = covering.find((m) => m.wordKey)?.wordKey;
    const cite = [...new Set(covering.map((m) => m.cite).filter(Boolean))].join(' ');
    const edit = covering.find((m) => m.edit)?.edit;
    const isInteractiveEdit =
      interactiveEdits &&
      Boolean(edit) &&
      covering.some((m) => m.className === 'mk-new' || m.className === 'ws-mk-chg' || m.className === 'mk-declined') &&
      !focusedEdits.has(edit!);
    if (isInteractiveEdit && edit) focusedEdits.add(edit);
    const isDeclined = covering.some((m) => m.className === 'mk-declined');
    out.push(
      <span
        key={`${a}-${b}-${cls}`}
        className={cls || undefined}
        data-wk={wk}
        data-cite={cite || undefined}
        data-edit={edit}
        tabIndex={isInteractiveEdit ? 0 : undefined}
        role={isInteractiveEdit ? 'button' : undefined}
        aria-label={
          isInteractiveEdit
            ? `${isDeclined ? 'Toggle on' : 'Toggle off'} proposed edit: ${piece.trim()}`
            : undefined
        }
        title={isInteractiveEdit ? (isDeclined ? 'Click or press Enter to use this change' : 'Click or press Enter to undo this change') : undefined}
      >
        {piece}
      </span>,
    );
  }
  emitGhosts(text.length);
  return out;
}
