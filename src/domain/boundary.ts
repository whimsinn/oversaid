import {
  LIMITS,
  REVIEW_TOPICS,
  type ReviewTopic,
  type CloudOutboundExcerpt,
  type CloudOutboundPayload,
  type DiffSegment,
  type Excerpt,
  type PublicSnapshot,
} from './types';

export interface EnvelopeIssue {
  readonly field: 'draft' | 'privateContext' | 'excerpts' | 'excerptLength';
  readonly message: string;
}

export function getPrivateContextCharCount(
  privateNote: string,
  intendedPoint: string,
  explicitKeepOuts: readonly string[],
): number {
  const keepOutLen = explicitKeepOuts.join(', ').length;
  return privateNote.length + intendedPoint.length + keepOutLen;
}

export function validateInputEnvelope(params: {
  candidateText: string;
  privateNote: string;
  intendedPoint: string;
  explicitKeepOuts: readonly string[];
  excerpts: readonly Excerpt[];
}): EnvelopeIssue[] {
  const issues: EnvelopeIssue[] = [];

  if (params.candidateText.length > LIMITS.MAX_DRAFT_CHARS) {
    issues.push({
      field: 'draft',
      message: `Draft is ${params.candidateText.length} characters (limit is ${LIMITS.MAX_DRAFT_CHARS}). Shorten the draft before continuing.`,
    });
  }

  const privateChars = getPrivateContextCharCount(
    params.privateNote,
    params.intendedPoint,
    params.explicitKeepOuts,
  );
  if (privateChars > LIMITS.MAX_PRIVATE_CONTEXT_CHARS) {
    issues.push({
      field: 'privateContext',
      message: `Combined private note, intended point, and keep-outs are ${privateChars} characters (limit is ${LIMITS.MAX_PRIVATE_CONTEXT_CHARS}). Shorten your private notes.`,
    });
  }

  if (params.excerpts.length > LIMITS.MAX_LIBRARY_EXCERPTS) {
    issues.push({
      field: 'excerpts',
      message: `At most ${LIMITS.MAX_LIBRARY_EXCERPTS.toLocaleString()} earlier posts are supported per alias. Remove extra posts.`,
    });
  }

  for (const excerpt of params.excerpts) {
    if (excerpt.text.length > LIMITS.MAX_EXCERPT_CHARS) {
      issues.push({
        field: 'excerptLength',
        message: `Excerpt ${excerpt.sourceId} is ${excerpt.text.length} characters (limit is ${LIMITS.MAX_EXCERPT_CHARS}). Shorten this excerpt.`,
      });
    }
  }

  return issues;
}

/** Deterministic FNV-1a 32-bit hash for snapshot content identity (non-cryptographic). */
export function computeSnapshotHash(
  candidateText: string,
  excerpts: readonly CloudOutboundExcerpt[],
  reviewTopics: readonly ReviewTopic[] = [],
): string {
  const canonical = JSON.stringify({ candidateText, excerpts, reviewTopics });
  let hash = 0x811c9dc5;
  for (let i = 0; i < canonical.length; i += 1) {
    hash ^= canonical.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `snap_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Deterministic coverage label owned by application state (Appendix B / Review Record #4).
 * Never depends on a model remembering to qualify an empty findings list.
 */
export function formatCoverageLabel(excerptCount: number): string {
  if (excerptCount === 0) {
    return 'No earlier posts included.';
  }
  if (excerptCount === 1) {
    return '1 selected excerpt included.';
  }
  return `${excerptCount} selected excerpts included.`;
}

const SENTENCE_BREAKS = /[.!?…]+['"”’)\]]*\s+|\n+/g;
const JSON_ESCAPES = /["\\\u0000-\u001f]/g;
const sendCostCache = new Map<string, number>();

/**
 * Estimated characters one earlier post adds to the reader packet: its text and escapes, plus the
 * JSON framing around its ID, date and each numbered sentence. Errs high so it bounds the real packet.
 */
export function estimateSendChars(text: string, suppliedDate = ''): number {
  let body = sendCostCache.get(text);
  if (body === undefined) {
    const sentences = 1 + (text.match(SENTENCE_BREAKS)?.length ?? 0);
    body = text.length + (text.match(JSON_ESCAPES)?.length ?? 0) + sentences * 28;
    if (sendCostCache.size > 20_000) sendCostCache.clear();
    sendCostCache.set(text, body);
  }
  return body + 64 + suppliedDate.length;
}

/**
 * Splits included, non-empty earlier posts into those that fit one cloud review (in the given order)
 * and those that exceed the per-send post count or estimated packet size.
 */
export function fitSendBudget<T extends Pick<Excerpt, 'selected' | 'text' | 'suppliedDate'>>(
  excerpts: readonly T[],
): { fitted: T[]; overflow: T[]; chars: number } {
  const fitted: T[] = [];
  const overflow: T[] = [];
  let chars = 0;
  for (const ex of excerpts) {
    if (!ex.selected || ex.text.trim().length === 0) continue;
    const cost = estimateSendChars(ex.text, ex.suppliedDate.trim());
    if (fitted.length < LIMITS.MAX_EXCERPTS && chars + cost <= LIMITS.MAX_SEND_ARCHIVE_CHARS) {
      fitted.push(ex);
      chars += cost;
    } else {
      overflow.push(ex);
    }
  }
  return { fitted, overflow, chars };
}

/**
 * Build an immutable public snapshot from committed/approved candidate text and selected excerpts.
 * Strictly drops local labels, unselected excerpts, empty excerpts, and unknown dates.
 */
export function buildPublicSnapshot(
  candidateVersion: number,
  candidateText: string,
  excerpts: readonly Excerpt[],
  reviewTopics: readonly ReviewTopic[] = [],
): PublicSnapshot {
  const selectedExcerpts: CloudOutboundExcerpt[] = fitSendBudget(excerpts).fitted
    .map((ex) => {
      const trimmedDate = ex.suppliedDate.trim();
      const entry: CloudOutboundExcerpt =
        trimmedDate.length > 0
          ? Object.freeze({
              sourceId: ex.sourceId,
              text: ex.text,
              suppliedDate: trimmedDate,
            })
          : Object.freeze({
              sourceId: ex.sourceId,
              text: ex.text,
            });
      return entry;
    });

  const frozenExcerpts = Object.freeze(selectedExcerpts);
  const snapshotId = computeSnapshotHash(candidateText, frozenExcerpts, reviewTopics);

  return Object.freeze({
    ...(reviewTopics.length ? { reviewTopics: Object.freeze([...reviewTopics]) } : {}),
    snapshotId,
    candidateVersion,
    candidateText,
    excerpts: frozenExcerpts,
  });
}

/**
 * Strict allow-listed outbound payload builder (Appendix A & C).
 * NEVER serializes workspace state directly. Only copies allow-listed fields:
 * `{ candidateText, excerpts: [{ sourceId, text, suppliedDate? }], reviewTopics? }`.
 */
export function buildCloudReviewPayload(snapshot: PublicSnapshot): CloudOutboundPayload {
  const excerpts: CloudOutboundExcerpt[] = snapshot.excerpts.map((ex) => {
    const cleanDate = typeof ex.suppliedDate === 'string' ? ex.suppliedDate.trim() : '';
    if (cleanDate.length > 0) {
      return Object.freeze({
        sourceId: String(ex.sourceId),
        text: String(ex.text),
        suppliedDate: cleanDate,
      });
    }
    return Object.freeze({
      sourceId: String(ex.sourceId),
      text: String(ex.text),
    });
  });

  const payload: CloudOutboundPayload = Object.freeze({
    ...(snapshot.reviewTopics?.length ? { reviewTopics: Object.freeze([...snapshot.reviewTopics]) } : {}),
    candidateText: String(snapshot.candidateText),
    excerpts: Object.freeze(excerpts),
  });

  assertCloudPayloadBoundary(payload);
  return payload;
}

const ALLOWED_TOP_LEVEL_KEYS = new Set(['candidateText', 'excerpts', 'reviewTopics']);
const ALLOWED_EXCERPT_KEYS = new Set(['sourceId', 'text', 'suppliedDate']);

/**
 * Runtime boundary guard asserting that an outbound cloud payload contains ONLY
 * the allow-listed personal-content fields defined in Appendix A.
 */
export function assertCloudPayloadBoundary(payload: unknown): asserts payload is CloudOutboundPayload {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new Error('Boundary violation: outbound cloud payload must be a plain object.');
  }

  const record = payload as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!ALLOWED_TOP_LEVEL_KEYS.has(key)) {
      throw new Error(`Boundary violation: disallowed top-level cloud payload field "${key}".`);
    }
  }

  if (typeof record.candidateText !== 'string') {
    throw new Error('Boundary violation: candidateText must be a string.');
  }
  if ('reviewTopics' in record) {
    const topics = record.reviewTopics;
    if (!Array.isArray(topics) || topics.length > LIMITS.MAX_CLOUD_FINDINGS || new Set(topics).size !== topics.length ||
        !topics.every(t => REVIEW_TOPICS.includes(t))) {
      throw new Error(`Boundary violation: review hints must be at most ${LIMITS.MAX_CLOUD_FINDINGS} distinct approved categories.`);
    }
  }
  if (!Array.isArray(record.excerpts)) {
    throw new Error('Boundary violation: excerpts must be an array.');
  }
  if (record.excerpts.length > LIMITS.MAX_EXCERPTS) {
    throw new Error(`Boundary violation: excerpts exceed limit of ${LIMITS.MAX_EXCERPTS}.`);
  }

  let excerptChars = 0;
  for (const item of record.excerpts) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new Error('Boundary violation: each outbound excerpt must be a plain object.');
    }
    const exRecord = item as Record<string, unknown>;
    for (const key of Object.keys(exRecord)) {
      if (!ALLOWED_EXCERPT_KEYS.has(key)) {
        throw new Error(`Boundary violation: disallowed excerpt field "${key}".`);
      }
    }
    if (typeof exRecord.sourceId !== 'string' || !/^E\d+$/.test(exRecord.sourceId)) {
      throw new Error(
        `Boundary violation: excerpt sourceId must be an opaque generated ID (e.g. "E1"), got "${String(exRecord.sourceId)}".`,
      );
    }
    if (typeof exRecord.text !== 'string') {
      throw new Error('Boundary violation: excerpt text must be a string.');
    }
    excerptChars += estimateSendChars(
      exRecord.text,
      typeof exRecord.suppliedDate === 'string' ? exRecord.suppliedDate.trim() : '',
    );
    if (excerptChars > LIMITS.MAX_SEND_ARCHIVE_CHARS) {
      throw new Error(
        `Boundary violation: earlier posts exceed ${LIMITS.MAX_SEND_ARCHIVE_CHARS.toLocaleString()} packet characters in one review.`,
      );
    }
    if (
      'suppliedDate' in exRecord &&
      (typeof exRecord.suppliedDate !== 'string' || exRecord.suppliedDate.trim().length === 0)
    ) {
      throw new Error('Boundary violation: suppliedDate must be omitted when empty or unknown.');
    }
  }
}

const ABBREV_END = /\b(?:St|Dr|Mr|Mrs|Ms|Mx|Prof|Rev|Sr|Jr|Inc|Ltd|Co|Corp|Mt|Ft|Ave|Rd|Blvd|Ln|Pl|Ct|No|vs|etc|e\.g|i\.e|U\.S|U\.K|a\.m|p\.m)\.\s*$/i;

export function segmentSentences(text: string): string[] {
  const raw = Array.from(new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text), ({ segment }) => segment);
  const merged: string[] = [];
  for (const part of raw) {
    if (merged.length > 0 && ABBREV_END.test(merged[merged.length - 1]!)) {
      merged[merged.length - 1] += part;
    } else {
      merged.push(part);
    }
  }
  return merged;
}

function numberPassages(text: string, prefix: string) {
  return segmentSentences(text).map((segment, i) => ({ id: prefix + (i + 1), text: segment }));
}

export function buildReaderPacket(payload: CloudOutboundPayload) {
  assertCloudPayloadBoundary(payload);
  return {
    reviewTopics: payload.reviewTopics ?? [],
    candidate: numberPassages(payload.candidateText, 'C'),
    excerpts: payload.excerpts.map(ex => ({
      sourceId: ex.sourceId,
      ...(ex.suppliedDate ? { suppliedDate: ex.suppliedDate } : {}),
      passages: numberPassages(ex.text, ex.sourceId + '.'),
    })),
  };
}

export function getPayloadByteLength(payload: CloudOutboundPayload): number {
  return new TextEncoder().encode(JSON.stringify(buildReaderPacket(payload))).length;
}

/**
 * Extracts explicit keep-out phrases from both explicit tags and common directives inside privateNote
 * (e.g. "keep out: family mortgage", "do not mention: custody", "must stay out: ...").
 */
export function extractAllKeepOutPhrases(
  privateNote: string,
  explicitKeepOuts: readonly string[],
): string[] {
  const result: string[] = [];
  const seen = new Set<string>();

  const pushClean = (raw: string) => {
    const cleaned = raw.trim().replace(/^["'“”‘’]+|["'“”‘’.,;]+$/g, '').trim();
    if (cleaned.length >= 2) {
      const key = cleaned.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        result.push(cleaned);
      }
    }
  };

  for (const item of explicitKeepOuts) {
    pushClean(item);
  }

  const patterns = [
    /(?:keep\s+out|must\s+stay\s+out|do\s+not\s+mention|don't\s+mention|leave\s+out)\s*[:\-]\s*([^\n.;]+)/gi,
  ];
  for (const regex of patterns) {
    let match: RegExpExecArray | null;
    while ((match = regex.exec(privateNote)) !== null) {
      const capture = match[1];
      if (!capture) continue;
      for (const part of capture.split(/,|;|\band\b/i)) {
        pushClean(part);
      }
    }
  }

  // Free-text instructions can also put the object before "out", e.g. "keep his
  // medication and workplace out". Preserve proper names and strip possessive determiners.
  for (const match of privateNote.matchAll(/\b(?:keep|leave)\s+(?!out\b)([^.!?;:\n]{1,120}?)\s+out\b/gi)) {
    for (const part of match[1]!.split(/,|\band\b/i)) {
      pushClean(part.trim().replace(/^(?:my|our|his|her|their|the)\s+/i, ''));
    }
  }
  return result;
}

/**
 * Token-preserving LCS diff for readable inline diffs and "newly introduced text" highlights
 * before subsequent cloud sends.
 */
export function computeWordDiff(beforeText: string, afterText: string): DiffSegment[] {
  if (beforeText === afterText) {
    return afterText.length > 0 ? [{ kind: 'equal', text: afterText }] : [];
  }
  if (beforeText.length === 0) {
    return [{ kind: 'added', text: afterText }];
  }
  if (afterText.length === 0) {
    return [{ kind: 'removed', text: beforeText }];
  }

  const tokenize = (s: string) => s.match(/\S+|\s+/g) ?? [];
  const aFull = tokenize(beforeText);
  const bFull = tokenize(afterText);

  // Trim shared prefix and suffix tokens before LCS so 6,000-character drafts with targeted edits
  // run in sub-millisecond time without hitting the quadratic DP safeguard.
  let prefixLen = 0;
  const minLen = Math.min(aFull.length, bFull.length);
  while (prefixLen < minLen && aFull[prefixLen] === bFull[prefixLen]) {
    prefixLen += 1;
  }
  let suffixLen = 0;
  while (
    suffixLen < minLen - prefixLen &&
    aFull[aFull.length - 1 - suffixLen] === bFull[bFull.length - 1 - suffixLen]
  ) {
    suffixLen += 1;
  }

  const a = aFull.slice(prefixLen, aFull.length - suffixLen);
  const b = bFull.slice(prefixLen, bFull.length - suffixLen);
  const prefixText = prefixLen > 0 ? aFull.slice(0, prefixLen).join('') : '';
  const suffixText = suffixLen > 0 ? aFull.slice(aFull.length - suffixLen).join('') : '';

  const m = a.length;
  const n = b.length;

  const wrapResult = (middle: DiffSegment[]): DiffSegment[] => {
    const raw: DiffSegment[] = [];
    if (prefixText) raw.push({ kind: 'equal', text: prefixText });
    raw.push(...middle);
    if (suffixText) raw.push({ kind: 'equal', text: suffixText });
    const merged: DiffSegment[] = [];
    for (const seg of raw) {
      if (!seg.text) continue;
      const prev = merged[merged.length - 1];
      if (prev && prev.kind === seg.kind) {
        merged[merged.length - 1] = { kind: prev.kind, text: prev.text + seg.text };
      } else {
        merged.push(seg);
      }
    }
    return merged;
  };

  if (m === 0 && n === 0) return wrapResult([]);
  if (m === 0) return wrapResult([{ kind: 'added', text: b.join('') }]);
  if (n === 0) return wrapResult([{ kind: 'removed', text: a.join('') }]);

  // Safeguard quadratic memory on huge pathological rewrites
  if (m * n > 400_000) {
    return wrapResult([
      { kind: 'removed', text: a.join('') },
      { kind: 'added', text: b.join('') },
    ]);
  }

  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i -= 1) {
    const row = dp[i]!;
    const nextRow = dp[i + 1]!;
    for (let j = n - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) {
        row[j] = (nextRow[j + 1] ?? 0) + 1;
      } else {
        row[j] = Math.max(nextRow[j] ?? 0, row[j + 1] ?? 0);
      }
    }
  }

  const raw: DiffSegment[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      raw.push({ kind: 'equal', text: a[i]! });
      i += 1;
      j += 1;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      raw.push({ kind: 'removed', text: a[i]! });
      i += 1;
    } else {
      raw.push({ kind: 'added', text: b[j]! });
      j += 1;
    }
  }
  while (i < m) {
    raw.push({ kind: 'removed', text: a[i]! });
    i += 1;
  }
  while (j < n) {
    raw.push({ kind: 'added', text: b[j]! });
    j += 1;
  }

  return wrapResult(raw);
}

export function snapshotsEqual(a: PublicSnapshot | null, b: PublicSnapshot | null): boolean {
  if (!a || !b) return false;
  return a.snapshotId === b.snapshotId && a.candidateVersion === b.candidateVersion;
}
