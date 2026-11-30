import {
  LIMITS,
  type ExactPin,
  type PublicSnapshot,
  type RawAtomicEdit,
  type RawCloudFinding,
  type RawLocalProposalOutput,
  type RejectedEditNotice,
  type ValidatedAtomicEdit,
  type ValidatedCitation,
  type ValidatedCloudFinding,
} from './types';

function resolveSourceText(snapshot: PublicSnapshot, sourceId: string): string | null {
  if (sourceId === 'CANDIDATE') {
    return snapshot.candidateText;
  }
  const found = snapshot.excerpts.find((ex) => ex.sourceId === sourceId);
  return found ? found.text : null;
}

/**
 * Verifies exact substring provenance against the immutable snapshot.
 * Matching a quote verifies where words came from, NOT truth, relevance, or interpretation (Appendix B.5).
 */
export function validateFindingsProvenance(
  rawFindings: readonly RawCloudFinding[],
  snapshot: PublicSnapshot,
  maxFindings: number = LIMITS.MAX_CLOUD_FINDINGS,
): {
  validated: ValidatedCloudFinding[];
  rejectedCount: number;
  rejectedReasons: string[];
} {
  const validated: ValidatedCloudFinding[] = [];
  const rejectedReasons: string[] = [];

  for (let idx = 0; idx < rawFindings.length; idx += 1) {
    const raw = rawFindings[idx];
    if (!raw) continue;

    if (!raw.summary || raw.summary.trim().length === 0) {
      rejectedReasons.push(`Finding #${idx + 1} rejected: empty summary.`);
      continue;
    }

    if (!Array.isArray(raw.citations) || raw.citations.length === 0) {
      rejectedReasons.push(`Finding #${idx + 1} rejected: missing source citations.`);
      continue;
    }

    const validCitations: ValidatedCitation[] = [];
    let invalidCitationError: string | null = null;

    for (const cite of raw.citations) {
      if (!cite || typeof cite.sourceId !== 'string' || typeof cite.exactQuote !== 'string') {
        invalidCitationError = `Finding #${idx + 1} rejected: malformed citation object.`;
        break;
      }
      const quote = cite.exactQuote;
      if (quote.trim().length === 0) {
        invalidCitationError = `Finding #${idx + 1} rejected: empty citation quote.`;
        break;
      }
      const sourceText = resolveSourceText(snapshot, cite.sourceId);
      if (sourceText === null) {
        invalidCitationError = `Finding #${idx + 1} rejected: unknown sourceId "${cite.sourceId}".`;
        break;
      }
      const matchStart = sourceText.indexOf(quote);
      if (matchStart === -1) {
        invalidCitationError = `Finding #${idx + 1} rejected: quote not found verbatim in ${cite.sourceId}.`;
        break;
      }
      validCitations.push({
        sourceId: cite.sourceId,
        exactQuote: quote,
        verified: true,
        matchStart,
        matchEnd: matchStart + quote.length,
      });
    }

    if (invalidCitationError) {
      rejectedReasons.push(invalidCitationError);
      continue;
    }

    if (validated.length >= maxFindings) {
      rejectedReasons.push(
        `Finding #${idx + 1} omitted: exceeds maximum of ${maxFindings} consequential findings.`,
      );
      continue;
    }

    validated.push({
      id: raw.id && raw.id.trim().length > 0 ? raw.id.trim() : `finding_${validated.length + 1}`,
      subjectKind: raw.subjectKind ?? 'author',
      subjectLabel: raw.subjectLabel?.trim() || 'Author',
      summary: raw.summary.trim(),
      whatCandidateAdds: raw.whatCandidateAdds?.trim() || '',
      necessaryAssumptions: raw.necessaryAssumptions?.trim() || '',
      citations: validCitations,
    });
  }

  return {
    validated,
    rejectedCount: rejectedReasons.length,
    rejectedReasons,
  };
}



function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeSearchText(str: string): string {
  return str.normalize('NFKC').replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
}

export function keepOutCount(text: string, keepOutPhrase: string): number {
  const phrase = keepOutPhrase.trim();
  if (!phrase) return 0;
  const words = escapeRegExp(normalizeSearchText(phrase)).replace(/\s+/g, '\\s+');
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}_])${words}(?![\\p{L}\\p{N}_])`, 'giu');
  return Array.from(normalizeSearchText(text).matchAll(pattern)).length;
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
    // O(N) exact length-bound + seam-window check for 9..16 edits so large multi-concern drafts never stall.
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
    // Check all singletons and contiguous 2- and 3-edit windows to catch seam keep-out assembly.
    for (let i = 0; i < validatedEdits.length; i += 1) {
      for (let win = 1; win <= 3 && i + win <= validatedEdits.length; win += 1) {
        const subset = validatedEdits.slice(i, i + win);
        const preview = applyAcceptedEdits(baseText, subset);
        if (violatesPreviewBounds(preview)) return rejectCombination(preview);
      }
    }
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
    rawEdits: Array.isArray(raw.edits) ? raw.edits : [],
    pins,
    keepOutPhrases,
  });

  const localObs = validateFindingsProvenance(
    Array.isArray(raw.localObservations) ? raw.localObservations : [],
    snapshot,
    LIMITS.MAX_CLOUD_FINDINGS,
  );

  // If the model asked for proposed_change but every edit was rejected (or empty), downgrade honestly
  let outcome = raw.outcome ?? 'no_change';
  if (outcome === 'proposed_change' && validatedEdits.length === 0) {
    outcome = 'no_change';
  }

  const rawAssessments = Array.isArray(raw.findingAssessments) ? raw.findingAssessments : [];
  const findingAssessments = validCloudFindingIds
    ? rawAssessments.filter((a) => validCloudFindingIds.has(a.findingId))
    : rawAssessments;

  const summary = {
    removed: Array.isArray(raw.summary?.removed)
      ? raw.summary.removed.map((s) => s.trim()).filter(Boolean)
      : [],
    newlyStated: Array.isArray(raw.summary?.newlyStated)
      ? raw.summary.newlyStated.map((s) => s.trim()).filter(Boolean)
      : [],
    stillInferable: Array.isArray(raw.summary?.stillInferable)
      ? raw.summary.stillInferable.map((s) => s.trim()).filter(Boolean)
      : [],
  };

  return {
    outcome,
    intendedPointReadback: (raw.intendedPointReadback ?? '').trim(),
    clarificationQuestion:
      raw.clarificationQuestion && raw.clarificationQuestion.trim().length > 0
        ? raw.clarificationQuestion.trim()
        : null,
    edits: validatedEdits,
    rejectedEdits,
    summary,
    conflictExplanation:
      raw.conflictExplanation && raw.conflictExplanation.trim().length > 0
        ? raw.conflictExplanation.trim()
        : null,
    findingAssessments,
    localObservations: localObs.validated,
  };
}

/**
 * Re-anchors existing exact pins when the candidate text changes manually.
 * Drops pins whose exact wording was edited away by the writer.
 */
export function reconcilePinsAfterTextChange(
  newText: string,
  pins: readonly ExactPin[],
): ExactPin[] {
  const next: ExactPin[] = [];
  for (const pin of pins) {
    const idx = newText.indexOf(pin.text);
    if (idx !== -1) {
      next.push({
        ...pin,
        start: idx,
        end: idx + pin.text.length,
      });
    }
  }
  return next;
}
