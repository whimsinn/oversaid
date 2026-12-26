import {
  LIMITS,
  type ExactPin,
  type PublicSnapshot,
  type RawAtomicEdit,
  type RawLocalProposalOutput,
  type RejectedEditNotice,
  type ValidatedAtomicEdit,
} from './types';

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const ASCII = /^[\x00-\x7F]*$/;

/** The same words without styling: no invisible characters or trademark signs, and one kind of apostrophe, quote and hyphen. */
function normalizeSearchText(str: string): string {
  if (ASCII.test(str)) return str;
  return str
    .replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, '')
    .replace(/[™℠®©]/g, ' ')
    .replace(/[‘’ʼ´]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .normalize('NFKC');
}

// These scripts put no space between words, so a letter beside a phrase doesn't mean that the word goes on.
export const UNSPACED_SCRIPTS = String.raw`\p{scx=Han}\p{scx=Hira}\p{scx=Kana}\p{scx=Thai}\p{scx=Lao}\p{scx=Khmr}\p{scx=Mymr}`;
const UNSPACED = `[${UNSPACED_SCRIPTS}]`;
const STARTS_UNSPACED = new RegExp(`^${UNSPACED}`, 'u');
const ENDS_UNSPACED = new RegExp(`${UNSPACED}$`, 'u');
const WORD_CHARACTER = String.raw`(?!${UNSPACED})[\p{L}\p{N}]`;

const phrasePatterns = new Map<string, RegExp | null>();

/** Matches any of the phrases as whole words in normalized text, ignoring letter case and spacing. Null without a phrase. */
function phrasePattern(phrases: readonly string[]): RegExp | null {
  const key = phrases.join('\0');
  let pattern = phrasePatterns.get(key);
  if (pattern === undefined) {
    const alternatives = phrases.map((phrase) => normalizeSearchText(phrase).trim()).filter(Boolean).map((phrase) =>
      (STARTS_UNSPACED.test(phrase) ? '' : `(?<!${WORD_CHARACTER})`) +
      escapeRegExp(phrase).replace(/\s+/g, '\\s+') +
      (ENDS_UNSPACED.test(phrase) ? '' : `(?!${WORD_CHARACTER})`));
    pattern = alternatives.length ? new RegExp(alternatives.join('|'), 'giu') : null;
    if (phrasePatterns.size >= 500) phrasePatterns.clear();
    phrasePatterns.set(key, pattern);
  }
  return pattern;
}

export function keepOutCount(text: string, keepOutPhrase: string): number {
  const plain = normalizeSearchText(text);
  // Building a pattern takes about a millisecond, and an archive can name a thousand people, so rule out most phrases by plain search.
  if (ASCII.test(keepOutPhrase) && !plain.toLowerCase().includes(keepOutPhrase.trim().split(/\s+/)[0]!.toLowerCase())) return 0;
  const pattern = phrasePattern([keepOutPhrase]);
  return pattern ? plain.match(pattern)?.length ?? 0 : 0;
}

/** Whether at least one of the phrases occurs, by the same rules as `keepOutCount`. */
export function mentionsAny(text: string, phrases: readonly string[]): boolean {
  const pattern = phrasePattern(phrases);
  return pattern !== null && normalizeSearchText(text).search(pattern) >= 0;
}

/** Where a phrase stands in a text, by the same rules as `keepOutCount`. */
export function findPhrase(text: string, keepOutPhrase: string): { start: number; end: number }[] {
  const pattern = phrasePattern([keepOutPhrase]);
  if (!pattern) return [];
  // Normalizing can change the length, so note where each normalized character came from. Accents join their letter.
  let normalized = '';
  const from: { start: number; end: number }[] = [];
  for (const { 0: letter, index: start } of text.matchAll(/\P{M}\p{M}*|\p{M}+/gu)) {
    const plain = normalizeSearchText(letter);
    normalized += plain;
    for (let i = 0; i < plain.length; i += 1) from.push({ start, end: start + letter.length });
  }
  return Array.from(normalized.matchAll(pattern), (m) => ({
    start: from[m.index]!.start,
    end: from[m.index + m[0].length - 1]!.end,
  }));
}

/**
 * Checks whether any edit overlaps a pinned exact phrase or removes a pinned substring.
 */
function violatesExactPin(
  baseText: string,
  editStart: number,
  editEnd: number,
  replacementText: string,
  pins: readonly ExactPin[],
): ExactPin | null {
  const candidateAfterSingleEdit =
    baseText.slice(0, editStart) + replacementText + baseText.slice(editEnd);

  for (const pin of pins) {
    if (pin.text.length === 0) continue;
    // Direct overlap with pinned span, unless replacement preserves the exact pinned text inside the span
    const overlaps = editStart < pin.end && editEnd > pin.start;
    if (overlaps && !replacementText.includes(pin.text)) {
      return pin;
    }
    // Global invariant: every active pinned substring must remain verbatim in resulting text
    if (!candidateAfterSingleEdit.includes(pin.text)) {
      return pin;
    }
  }
  return null;
}

/**
 * Two or more edits that together build a blocked phrase, or null. What stands between them, with each edit there on or
 * off, must then be part of that phrase. That leaves few choices to try, and only the text around them is searched.
 */
function findAssembledKeepOut(
  baseText: string,
  edits: readonly ValidatedAtomicEdit[],
  keepOutPhrases: readonly string[],
): ValidatedAtomicEdit[] | null {
  const tighten = (text: string) => normalizeSearchText(text).replace(/\s+/g, '').toUpperCase();
  const blocked = keepOutPhrases.map(tighten);
  const reach = 4 * Math.max(0, ...keepOutPhrases.map((phrase) => phrase.length)) + 16;

  // `inner` is the text after the first edit, and `last` is the edit that it reaches.
  const extend = (first: number, last: number, inner: string, chosen: ValidatedAtomicEdit[]): ValidatedAtomicEdit[] | null => {
    const next = edits[last + 1];
    if (!next) return null;
    const between = inner + baseText.slice(edits[last]!.end, next.start);
    const tight = tighten(between);
    if (!blocked.some((phrase) => phrase.includes(tight))) return null;
    const { start, replacementText } = edits[first]!;
    const [before, after] = [baseText.slice(Math.max(0, start - reach), start), baseText.slice(next.end, next.end + reach)];
    const original = before + baseText.slice(start, next.end) + after;
    const edited = before + replacementText + between + next.replacementText + after;
    const withNext = [...chosen, next];
    if (keepOutPhrases.some((phrase) => keepOutCount(edited, phrase) > keepOutCount(original, phrase))) return withNext;
    return extend(first, last + 1, between + next.replacementText, withNext) ??
      extend(first, last + 1, between + next.originalText, chosen);
  };
  for (let first = 0; first < edits.length; first += 1) {
    const found = extend(first, first, '', [edits[first]!]);
    if (found) return found;
  }
  return null;
}

/**
 * Validates every proposed atomic edit against:
 * 1. Exact unambiguous substring target in the immutable edit base
 * 2. Non-overlapping edit spans
 * 3. Exact phrase pin preservation
 * 4. Explicit keep-out phrase non-introduction
 */
export function validateProposedEdits(params: {
  baseText: string;
  rawEdits: readonly RawAtomicEdit[];
  pins: readonly ExactPin[];
  keepOutPhrases: readonly string[];
}): {
  validatedEdits: ValidatedAtomicEdit[];
  rejectedEdits: RejectedEditNotice[];
} {
  const { baseText, rawEdits, pins, keepOutPhrases } = params;
  const validatedEdits: ValidatedAtomicEdit[] = [];
  const rejectedEdits: RejectedEditNotice[] = [];

  for (let idx = 0; idx < rawEdits.length; idx += 1) {
    const raw = rawEdits[idx];
    if (!raw) continue;

    const originalText = raw.originalText ?? '';
    const replacementText = raw.replacementText;

    if (typeof originalText !== 'string' || typeof replacementText !== 'string') {
      throw Error('The editor returned an incomplete replacement. Your draft is unchanged.');
    }

    if (originalText.length === 0) {
      rejectedEdits.push({
        originalText,
        replacementText,
        reason: 'Edit rejected: empty target text.',
      });
      continue;
    }

    if (originalText === replacementText) {
      // No-op edit, skip silently
      continue;
    }

    const firstIndex = baseText.indexOf(originalText);
    if (firstIndex === -1) {
      rejectedEdits.push({
        originalText,
        replacementText,
        reason: 'Edit rejected: target passage does not match the current draft verbatim.',
      });
      continue;
    }

    const secondIndex = baseText.indexOf(originalText, firstIndex + 1);
    if (secondIndex !== -1) {
      rejectedEdits.push({
        originalText,
        replacementText,
        reason:
          'Edit rejected: target passage appears multiple times in the draft and is ambiguous.',
      });
      continue;
    }

    const start = firstIndex;
    const end = firstIndex + originalText.length;

    const overlapsExisting = validatedEdits.some((e) => start < e.end && end > e.start);
    if (overlapsExisting) {
      rejectedEdits.push({
        originalText,
        replacementText,
        reason: 'Edit rejected: overlaps another proposed edit span.',
      });
      continue;
    }

    const violatedPin = violatesExactPin(baseText, start, end, replacementText, pins);
    if (violatedPin) {
      rejectedEdits.push({
        originalText,
        replacementText,
        reason: `Edit rejected: would alter pinned wording "${violatedPin.text}".`,
      });
      continue;
    }

    const nextText = baseText.slice(0, start) + replacementText + baseText.slice(end);
    const violatedKeepOut = keepOutPhrases.find(
      (phrase) => keepOutCount(nextText, phrase) > keepOutCount(baseText, phrase),
    );
    if (violatedKeepOut) {
      rejectedEdits.push({
        originalText,
        replacementText,
        reason: `Edit rejected: introduces keep-out phrase "${violatedKeepOut}".`,
      });
      continue;
    }

    const suggestedId = raw.id?.trim();
    let id = suggestedId || `edit_${idx + 1}`;
    while (validatedEdits.some(edit => edit.id === id)) id += '_';
    validatedEdits.push({
      id,
      originalText,
      replacementText,
      rationale: raw.rationale?.trim() || 'Clarify while minimizing unnecessary disclosure.',
      category: raw.category ?? 'remove_clue',
      start,
      end,
      accepted: true,
    });
  }

  // Sort edits in document order for predictable UI & clean application
  validatedEdits.sort((a, b) => a.start - b.start);

  // Final holistic check: combined application must still satisfy all pins & keep-outs.
  // Every subset can become the visible post when its checkboxes change. Two or more
  // individually harmless edits can assemble a blocked phrase at their seam.
  const combinedPreview = applyAcceptedEdits(baseText, validatedEdits);
  if (validatedEdits.length > LIMITS.MAX_ATOMIC_EDITS) throw Error('The editor returned too many changes.');

  const baseKeepOutCounts = keepOutPhrases.map((phrase) => keepOutCount(baseText, phrase));
  const violatesPreviewBounds = (preview: string): boolean => {
    if (!preview.trim() || preview.length > LIMITS.MAX_DRAFT_CHARS) return true;
    for (let k = 0; k < keepOutPhrases.length; k += 1) {
      if (keepOutCount(preview, keepOutPhrases[k]!) > baseKeepOutCounts[k]!) return true;
    }
    return false;
  };

  const rejectCombination = (preview: string) => ({
    validatedEdits: [],
    rejectedEdits: [
      ...rejectedEdits,
      {
        originalText: baseText,
        replacementText: preview,
        reason: 'This combination would introduce a keep-out phrase or leave the post outside its length limits.',
      },
    ],
  });

  if (validatedEdits.length <= 8) {
    // Exact exhaustive subset check for up to 8 edits (<= 255 subsets).
    for (let selection = 1; selection < (1 << validatedEdits.length); selection++) {
      const preview = applyAcceptedEdits(baseText, validatedEdits.filter((_, i) => (selection & (1 << i)) !== 0));
      if (violatesPreviewBounds(preview)) {
        return rejectCombination(preview);
      }
    }
  } else {
    // O(N) length-bound + seam check for 9..16 edits so large multi-concern drafts never stall.
    const growingEdits = validatedEdits.filter((e) => e.replacementText.length > e.originalText.length);
    if (growingEdits.length > 0) {
      const maxLenPreview = applyAcceptedEdits(baseText, growingEdits);
      if (violatesPreviewBounds(maxLenPreview)) return rejectCombination(maxLenPreview);
    }
    const shrinkingEdits = validatedEdits.filter(
      (e) => e.replacementText.trim().length === 0 || e.replacementText.length <= e.originalText.length,
    );
    if (shrinkingEdits.length > 0) {
      const minPreview = applyAcceptedEdits(baseText, shrinkingEdits);
      if (violatesPreviewBounds(minPreview)) return rejectCombination(minPreview);
    }
    if (violatesPreviewBounds(combinedPreview)) {
      return rejectCombination(combinedPreview);
    }
    const assembled = findAssembledKeepOut(baseText, validatedEdits, keepOutPhrases);
    if (assembled) return rejectCombination(applyAcceptedEdits(baseText, assembled));
  }
  for (const pin of pins) {
    if (pin.text.length > 0 && !combinedPreview.includes(pin.text)) {
      // Defensive fallback: reject all edits if combined set somehow broke a pin
      return {
        validatedEdits: [],
        rejectedEdits: [
          ...rejectedEdits,
          {
            originalText: baseText,
            replacementText: combinedPreview,
            reason: `Combined edits rejected: failed exact pin preservation for "${pin.text}".`,
          },
        ],
      };
    }
  }

  return { validatedEdits, rejectedEdits };
}

/**
 * Deterministically computes the exact visible proposed post from the immutable edit base
 * and the writer's individual accept/reject choices.
 */
export function applyAcceptedEdits(
  baseText: string,
  edits: readonly ValidatedAtomicEdit[],
): string {
  const active = edits
    .filter((edit) => edit.accepted)
    .slice()
    .sort((a, b) => b.start - a.start); // Apply from end to start so indices stay valid

  let result = baseText;
  for (const edit of active) {
    // Double-check exact target before splicing
    if (result.slice(edit.start, edit.end) !== edit.originalText) {
      continue;
    }
    result = result.slice(0, edit.start) + edit.replacementText + result.slice(edit.end);
  }
  return result;
}

export function validateLocalProposalOutput(params: {
  raw: RawLocalProposalOutput;
  snapshot: PublicSnapshot;
  pins: readonly ExactPin[];
  keepOutPhrases: readonly string[];
  validCloudFindingIds?: ReadonlySet<string>;
}) {
  const { raw, snapshot, pins, keepOutPhrases, validCloudFindingIds } = params;

  const { validatedEdits, rejectedEdits } = validateProposedEdits({
    baseText: snapshot.candidateText,
    rawEdits: raw.edits,
    pins,
    keepOutPhrases,
  });

  // If the model asked for proposed_change but every edit was rejected (or empty), downgrade honestly
  let outcome = raw.outcome;
  if (outcome === 'proposed_change' && validatedEdits.length === 0) {
    outcome = 'no_change';
  }

  return {
    outcome,
    intendedPointReadback: raw.intendedPointReadback,
    edits: validatedEdits,
    rejectedEdits,
    summary: raw.summary,
    conflictExplanation: raw.conflictExplanation,
    findingAssessments: validCloudFindingIds
      ? raw.findingAssessments.filter((a) => validCloudFindingIds.has(a.findingId))
      : raw.findingAssessments,
  };
}

/** The occurrence of `words` closest to where they are expected, or -1. */
function nearestIndexOf(text: string, words: string, expected: number): number {
  let nearest = -1;
  for (let at = text.indexOf(words); at !== -1; at = text.indexOf(words, at + 1)) {
    if (nearest !== -1 && Math.abs(at - expected) >= Math.abs(nearest - expected)) break;
    nearest = at;
  }
  return nearest;
}

/**
 * Re-anchors existing exact pins when the candidate text changes manually. A pin stays on the words the
 * writer chose even when the same words appear elsewhere, and is dropped once its wording is gone.
 */
export function reconcilePinsAfterTextChange(
  oldText: string,
  newText: string,
  pins: readonly ExactPin[],
): ExactPin[] {
  if (pins.length === 0) return [];
  // Everything after the edited span moves by the difference in length.
  const shared = Math.min(oldText.length, newText.length);
  let head = 0;
  while (head < shared && oldText[head] === newText[head]) head += 1;
  let tail = 0;
  while (tail < shared - head && oldText[oldText.length - 1 - tail] === newText[newText.length - 1 - tail]) tail += 1;

  const next: ExactPin[] = [];
  for (const pin of pins) {
    const moved = pin.start >= oldText.length - tail ? newText.length - oldText.length : 0;
    const start = nearestIndexOf(newText, pin.text, pin.start + moved);
    if (start === -1 || next.some((kept) => kept.start === start && kept.text === pin.text)) continue;
    next.push({ ...pin, start, end: start + pin.text.length });
  }
  return next;
}
