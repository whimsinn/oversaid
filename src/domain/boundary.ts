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

// Every character that can end a numbered passage: sentence punctuation in any script, or a line break.
// A period directly before a lowercase letter or digit ("example.com", "3.14") never does.
const PASSAGE_BREAKS =
  /(?:(?![.\u2024\ufe52\uff0e])\p{Sentence_Terminal})+|[.\u2024\ufe52\uff0e]+(?![.\u2024\ufe52\uff0e\p{Ll}\p{Nd}])|\r\n|[\n\r\u0085\u2028\u2029]/gu;
/** The text ends with its last break, so no passage follows it. Closing quotes and brackets belong to the sentence they close. */
const ENDS_WITH_BREAK = /(?:\p{Sentence_Terminal}["'\p{Pe}\p{Pf}]*|[\n\r\u0085\u2028\u2029])$/u;
const JSON_SHORT_ESCAPES = /["\\\b\f\n\r\t]/g;
// Other control characters and lone surrogates are written as \uXXXX, five characters more than they hold.
const JSON_LONG_ESCAPES = /[\u0000-\u0007\u000b\u000e-\u001f]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/**
 * Upper bound on the characters one earlier post adds to the reader packet: its text and escapes, plus the
 * JSON framing around its ID, date and each numbered sentence.
 */
export function estimateSendChars(text: string, suppliedDate = ''): number {
  const count = (pattern: RegExp) => text.match(pattern)?.length ?? 0;
  const passages = count(PASSAGE_BREAKS) + (ENDS_WITH_BREAK.test(text) ? 0 : 1);
  return text.length + count(JSON_SHORT_ESCAPES) + count(JSON_LONG_ESCAPES) * 5 +
    passages * 28 + Math.max(0, passages - 99) + 64 + suppliedDate.length;
}

// An edited post is a new object, so a saved cost can never go out of date, and it leaves memory with its post.
const sendCosts = new WeakMap<object, number>();

/**
 * Splits included, non-empty earlier posts into those that fit one cloud review (in the given order)
 * and those that exceed the per-send post count or estimated packet size.
 */
export function fitSendBudget<T extends Pick<Excerpt, 'selected' | 'text' | 'suppliedDate'>>(
  excerpts: readonly T[],
  maxChars: number = LIMITS.MAX_SEND_ARCHIVE_CHARS,
): { fitted: T[]; overflow: T[]; chars: number } {
  const fitted: T[] = [];
  const overflow: T[] = [];
  let chars = 0;
  for (const ex of excerpts) {
    if (!ex.selected || ex.text.trim().length === 0) continue;
    let cost = sendCosts.get(ex);
    if (cost === undefined) sendCosts.set(ex, (cost = estimateSendChars(ex.text, ex.suppliedDate.trim())));
    if (fitted.length < LIMITS.MAX_EXCERPTS && chars + cost <= maxChars) {
      fitted.push(ex);
      chars += cost;
    } else {
      overflow.push(ex);
    }
  }
  return { fitted, overflow, chars };
}

const sourceNumber = (sourceId: string) => Number(sourceId.slice(1));

/**
 * Build an immutable public snapshot from committed/approved candidate text and selected excerpts.
 * Strictly drops local labels, unselected excerpts, empty excerpts, and unknown dates. Posts always go out
 * in the order they were added: the preview ranks them by the private note, and that order would hint at it.
 */
export function buildPublicSnapshot(
  candidateVersion: number,
  candidateText: string,
  excerpts: readonly Excerpt[],
  reviewTopics: readonly ReviewTopic[] = [],
): PublicSnapshot {
  const selectedExcerpts: CloudOutboundExcerpt[] = fitSendBudget(excerpts).fitted
    .sort((a, b) => sourceNumber(a.sourceId) - sourceNumber(b.sourceId))
    .map((ex) => {
      const suppliedDate = ex.suppliedDate.trim();
      return Object.freeze({ sourceId: ex.sourceId, text: ex.text, ...(suppliedDate ? { suppliedDate } : {}) });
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
 * Strict allow-listed outbound payload builder.
 * NEVER serializes workspace state directly. Only copies allow-listed fields:
 * `{ candidateText, excerpts: [{ sourceId, text, suppliedDate? }], reviewTopics? }`.
 */
export function buildCloudReviewPayload(snapshot: PublicSnapshot): CloudOutboundPayload {
  const excerpts: CloudOutboundExcerpt[] = snapshot.excerpts.map((ex) => {
    const suppliedDate = typeof ex.suppliedDate === 'string' ? ex.suppliedDate.trim() : '';
    return Object.freeze({
      sourceId: String(ex.sourceId),
      text: String(ex.text),
      ...(suppliedDate ? { suppliedDate } : {}),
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
 * the allow-listed personal-content fields.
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

// Abbreviations that always run on into the next word, even a capitalised one.
const TITLE_END = /\b(?:Mt|Ft|[Dd]r|[Mm](?:rs?|s|x)|[Pp]rof|[Rr]ev|[Vv]s|[Ee]\.g|[Ii]\.e)\.[^\S\r\n]*$/;
// These can also close a sentence: "We met at 5 p.m. Then I left." against "Main St. Station". A single letter is an initial.
export const ABBREV_END =
  /\b(?:St|Sr|Jr|Inc|Ltd|Co|Corp|Ave|Rd|Blvd|Ln|Pl|Ct|U\.S|U\.K|[Ee]tc|[AaPp]\.[Mm]|[A-HJ-Z])\.[^\S\r\n]*$/;
const OPENS_SENTENCE =
  /^["'“‘(\[]*(?:I|We|You|He|She|It|They|My|Our|Your|His|Her|Its|Their|The|This|That|These|Those|There|A|An|Then|Now|Later|Today|Nobody|Everyone|Someone|Please|But|And|So|Or|If|When|While|After|Before|Because|Not|No|Yes|Is|Are|Was|Were|Do|Does|Did|Can|Could|Would|Should|What|Why|Who|Where|How)\b/;
// "No. 7" is a number. "I said no. Then" is the end of a sentence.
const NUMBER_ABBREV_END = /\b[Nn]o\.[^\S\r\n]*$/;
const sentenceSegmenter = new Intl.Segmenter('en', { granularity: 'sentence' });

export function segmentSentences(text: string): string[] {
  const merged: string[] = [];
  for (const { segment } of sentenceSegmenter.segment(text)) {
    const last = merged.at(-1);
    if (
      last !== undefined &&
      // A blank line is not a passage of its own.
      (!segment.trim() || !last.trim() || TITLE_END.test(last) || (ABBREV_END.test(last) && !OPENS_SENTENCE.test(segment)) ||
        (/^\d/.test(segment) && NUMBER_ABBREV_END.test(last)))
    ) {
      merged[merged.length - 1] = last + segment;
    } else {
      merged.push(segment);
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

const BULLET = /^\s*(?:[-–•*]|\d+[.)])\s+/;
const KEEP_OUT_LIST =
  /(?:keep\s+out|must\s+stay\s+out|(?:do\s+not|don['’ʼ]?t)\s+mention|leave\s+out)(?:\s*[:–—]|\s+-|-(?=\s|$))\s*(.*)/i;

// "Keep that out" names nothing, and "keep going out" or "leave home and go out" isn't about the post.
// The verbs are listed because Beijing, Reading and "the wedding" are real keep-outs.
const NOT_A_KEEP_OUT = new RegExp(`^(?:${[
  '(?:all (?:of )?)?(?:it|this|that|these|those|them|him|her|us|me|you)(?: all)?',
  '(?:(?:all|any|the|my|other) )*(?:names?|details|specifics|everything|anything|all)',
  '(?:coming|going|getting|hanging|finding|figuring|freaking|spacing|zoning|lashing|stressing|letting|sneaking)(?: .*)?',
  'acting|asking|backing|bailing|breaking|burning|calling|checking|crying|dropping|eating|falling|giving|helping|leaving',
  'missing|moving|opting|passing|reaching|running|sending|sorting|speaking|standing|starting|staying|sticking|taking',
  'trying|turning|wearing|working',
  '.* (?:go|come|get|hang|head|find|eat|went|came|got|am|is|are|was|were)',
].join('|')})$`, 'i');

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
    const cleaned = raw.trim().replace(/^["'“”‘’]+|["'“”‘’.,;!?]+$/g, '').trim();
    if (cleaned.length >= 2) {
      const key = cleaned.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        result.push(cleaned);
      }
    }
  };
  const pushEach = (list: string, tidy = (part: string) => part) => {
    for (const part of list.split(/[,;]|\b(?:and|or)\b/i)) pushClean(tidy(part.trim()));
  };

  for (const item of explicitKeepOuts) {
    pushClean(item);
  }

  // "Keep out:" with nothing after it takes the lines below it, up to a blank one.
  let listing = false;
  for (const line of privateNote.split('\n')) {
    if (!line.trim()) listing = false;
    // By sentence, because "St. Mark's" and "the U.S. Embassy" don't end a list.
    for (const sentence of segmentSentences(line.replace(BULLET, ''))) {
      const list = KEEP_OUT_LIST.exec(sentence)?.[1];
      if (list !== undefined) listing = !list.trim();
      if (list || listing) pushEach(list ?? sentence);

      // Free-text instructions can also put the object before "out", e.g. "keep his
      // medication and workplace out". Preserve proper names and strip possessive determiners.
      for (const match of sentence.matchAll(/\b(?:keep|leave)\s+(?!out\b)([^;:]{1,120}?)\s+out\b/gi)) {
        const object = match[1]!.replace(/\s+/g, ' ');
        if (!NOT_A_KEEP_OUT.test(object)) pushEach(object, (part) => part.replace(/^(?:my|our|his|her|their|the)\s+/i, ''));
      }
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
