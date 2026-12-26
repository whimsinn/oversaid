import {
  getGenerativeModel,
  InferenceMode,
  InferenceSource,
  type GenerativeModel,
  type LanguageModelMessage,
} from 'firebase/ai';
import {
  extractAllKeepOutPhrases,
} from '../domain/boundary';
import {
  parsePrivateConcernLines,
} from '../domain/concerns';
import {
  validateProposedEdits,
  applyAcceptedEdits,
  keepOutCount,
} from '../domain/validation';
import {
  sharedWords,
  words,
} from '../domain/concordance';
import type {
  CloudReviewResult,
  ExactPin,
  LocalProposal,
  LocalProposalOrigin,
  FindingAssessment,
  EditOutcome,
  RawAtomicEdit,
  PublicSnapshot,
  ValidatedCitation,
  RejectedEditNotice,
} from '../domain/types';
import {
  LIMITS,
  TOPIC_LABELS,
} from '../domain/types';
import {
  getIsolatedLocalAI,
} from './firebaseClient';
import {
  getBrowserLanguageModel,
  isEmbeddedNonChromeBrowser,
  localAvailability,
  LocalCapacityError,
  LocalUnavailableError,
  LOCAL_EXPECTED_OPTIONS,
  type BrowserLanguageModelSession,
  type BrowserLanguageModelStatic,
} from './localRuntime';
import {
  generateWebGpuTurn,
  getLoadedWebGpuModelLabel,
  isWebGpuEngineReady,
  WebGpuCapacityError,
  WebGpuDeviceError,
} from './webgpuLocal';
import {
  checkSchema,
  deletionCheckSchema,
  focusSchema,
  locateSchema,
  nanoEditSchema,
  NANO_FOCUS,
  NANO_LOCATE,
  NANO_CHECK,
  NANO_CHECK_DELETION,
  NANO_WRITE,
  readFocus,
  focusContext,
  readLocation,
  readEdits,
  readVerdict,
  readComparison,
  summarizeEdits,
  draftSentences,
  describesUniqueRole,
  locateCitedPhrase,
  omitUniqueModifier,
  broadenShiftTime,
  isConcretePrivateValue,
  isNonIdentifyingSpan,
  hasIndirectCrossPostCue,
  hasProperPlaceOrAddress,
  essentialRelationships,
  essentialProtectedTerms,
  historicalQualifiers,
  supportedFocus,
  fitReplacement,
  omitPrivateClause,
  shouldUsePrivateClauseShortcut,
  introducedDetail,
  emailAddresses,
  directContacts,
  phoneNumbers,
  socialHandles,
  personalUrls,
  omitContactAddress,
  omitAddressDeclaration,
  groundDraftClues,
  isExampleAddress,
  anchorRepeatedEdit,
  repeatsSentenceOpening,
  hasPreviewRepetitionGlitch,
  semanticDriftOrSynonymLeak,
  hasUnlocatedEntity,
  leakedIdentifier,
  supportsAdditionalClue,
  fitsRepeatedPhrase,
  unsupportedPlaceWord,
} from './nanoEditor';

/** Reserve output tokens so structured JSON isn't clipped by the local context ceiling. */
const LOCAL_OUTPUT_RESERVE_TOKENS = 768;

const CHROMIUM_ECHO_STUB_PREFIX = 'On-device model is not available in Chromium';

/** Starts Chrome's own download of Gemini Nano. */
export async function downloadNano(onProgress: (progress01: number) => void): Promise<void> {
  const localAI = getIsolatedLocalAI();
  const model = getGenerativeModel(
    localAI,
    {
      mode: InferenceMode.ONLY_ON_DEVICE,
      onDeviceParams: {
        createOptions: LOCAL_EXPECTED_OPTIONS,
      },
    },
    { baseUrl: 'https://invalid.local-only.alias' },
  );
  await model.initializeDeviceModel(onProgress);
}

/**
 * Pre-flight guard for EVERY `ONLY_ON_DEVICE` invocation.
 * Mitigates @firebase/ai@3.1.0's behavior where missing `window.LanguageModel` results in
 * `chromeAdapter === undefined` and accidental cloud fallback.
 */
async function assertStrictLocalAvailability(): Promise<BrowserLanguageModelStatic> {
  const lm = getBrowserLanguageModel();
  if (!lm || isEmbeddedNonChromeBrowser(navigator.userAgent)) {
    throw new LocalUnavailableError(
      'On-device Gemini Nano is not available in this browser. Private notes were kept local and NOT sent anywhere.',
    );
  }
  const avail = await localAvailability(lm);
  if (avail !== 'available' && avail !== 'readily') {
    throw new LocalUnavailableError(
      avail === 'downloadable' || avail === 'downloading'
        ? 'Gemini Nano is not finished downloading yet. Complete the local model download first; private notes remain strictly on this device.'
        : 'On-device Gemini Nano is unavailable on this device. Private notes remain strictly on this device.',
    );
  }
  return lm;
}

/** The context window each model has reported. Measuring takes a session of its own, which a small request can skip. */
const contextWindows = new WeakMap<BrowserLanguageModelStatic, number>();

/** Whether a request is far below the budget. English runs at about four bytes a token, so two leaves a wide margin. */
function clearlyFits(lm: BrowserLanguageModelStatic, ...parts: string[]): boolean {
  const contextWindow = contextWindows.get(lm) ?? 0;
  return new TextEncoder().encode(parts.join('')).length / 2 <= contextWindow - LOCAL_OUTPUT_RESERVE_TOKENS;
}

/**
 * Budgets the COMPLETE local request (system prompt + user prompt + schema + reserved output headroom)
 * strictly on-device via Chrome's local `measureInputUsage`. NEVER calls a cloud token-counting API.
 */
async function checkLocalTokenBudget(params: {
  lm: BrowserLanguageModelStatic;
  systemInstruction: string;
  userPrompt: string;
  responseConstraint: object;
  signal: AbortSignal;
}): Promise<void> {
  const { lm, systemInstruction, userPrompt, responseConstraint } = params;
  if (clearlyFits(lm, systemInstruction, userPrompt, JSON.stringify(responseConstraint))) return;
  let session: BrowserLanguageModelSession | null = null;
  try {
    session = await lm.create({
      ...LOCAL_EXPECTED_OPTIONS,
      signal: params.signal,
      initialPrompts: [
        { role: 'system', content: [{ type: 'text', value: systemInstruction }] },
      ],
    });
    const contextWindow = session.contextWindow ?? session.inputQuota ?? null;
    if (contextWindow !== null) contextWindows.set(lm, contextWindow);
    const baseUsage = session.contextUsage ?? session.inputUsage ?? 0;

    let promptTokens: number | null = null;
    const measureFn =
      typeof session.measureContextUsage === 'function'
        ? session.measureContextUsage.bind(session)
        : typeof session.measureInputUsage === 'function'
          ? session.measureInputUsage.bind(session)
          : null;
    if (measureFn) {
      const userMessage: LanguageModelMessage[] = [
        { role: 'user', content: [{ type: 'text', value: userPrompt }] },
      ];
      promptTokens = await measureFn(userMessage, {
        responseConstraint,
      });
    }

    if (contextWindow !== null && promptTokens !== null) {
      const totalEstimatedInput = baseUsage + promptTokens;
      const safeInputCeiling = Math.max(0, contextWindow - LOCAL_OUTPUT_RESERVE_TOKENS);
      if (totalEstimatedInput > safeInputCeiling) {
        throw new LocalCapacityError(totalEstimatedInput, safeInputCeiling);
      }
    }
  } finally {
    session?.destroy();
  }
}

function createStrictLocalModel(
  systemInstruction: string,
  responseConstraint: object,
  signal: AbortSignal,
): GenerativeModel {
  const localAI = getIsolatedLocalAI();
  // Defense-in-depth verified against @firebase/ai@3.1.0:
  // If a non-browser entrypoint of @firebase/ai were ever loaded, chromeAdapterFactory would be
  // undefined and callCloudOrDevice() would silently fall back to cloud even in ONLY_ON_DEVICE mode.
  const aiWithAdapter = localAI as unknown as { chromeAdapterFactory?: unknown };
  if (typeof aiWithAdapter.chromeAdapterFactory !== 'function') {
    throw new LocalUnavailableError(
      'Browser on-device adapter is not registered in Firebase AI Logic. Private material kept local.',
    );
  }
  // Note: @firebase/ai@3.1.0 ChromeAdapterImpl forwards `onDeviceParams.createOptions` to
  // LanguageModel.create() and `onDeviceParams.promptOptions` to session.prompt(), while ignoring
  // top-level `systemInstruction`. Passing system prompt via `createOptions.initialPrompts` ensures
  // Gemini Nano actually receives our system prompt!
  const model = getGenerativeModel(
    localAI,
    {
      mode: InferenceMode.ONLY_ON_DEVICE,
      onDeviceParams: {
        createOptions: {
          ...LOCAL_EXPECTED_OPTIONS,
          signal,
          initialPrompts: [
            { role: 'system', content: [{ type: 'text', value: systemInstruction }] },
          ],
        },
        promptOptions: { responseConstraint, signal } as { responseConstraint: object },
      },
    },
    { baseUrl: 'https://invalid.local-only.alias' },
  );
  // The pinned SDK routes a missing adapter to its cloud branch even in local-only mode.
  if (!(model as unknown as { chromeAdapter?: unknown }).chromeAdapter) {
    throw new LocalUnavailableError('The on-device adapter could not start. Open Oversaid in desktop Chrome.');
  }
  return model;
}

const MAX_PASSAGES_PER_WRITE_BATCH = 2;

/**
 * Selects and trims the most relevant earlier excerpts strictly on-device before passing
 * context into a compact local model (4K WebGPU / 9K Chrome Nano), preventing token overflow
 * when a cloud review included many long excerpts.
 */
function selectCompactEvidence(
  texts: readonly string[],
  referenceText: string,
  maxItems = 4,
  maxCharsEach = 320,
): string[] {
  const nonEmpty = texts.map(t => t.trim()).filter(Boolean);
  const refWords = words(referenceText);
  const clip = (text: string): string => {
    if (text.length <= maxCharsEach) return text;
    const shared = sharedWords(words(text), refWords);
    if (shared.length > 0) {
      const idx = text.toLowerCase().indexOf(shared[0]!.toLowerCase());
      if (idx > 60) {
        const start = Math.max(0, idx - 80);
        const end = Math.min(text.length, start + maxCharsEach);
        return (start > 0 ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '');
      }
    }
    return text.slice(0, maxCharsEach - 1) + '…';
  };
  if (nonEmpty.length <= maxItems) {
    return nonEmpty.map(clip);
  }
  const ranked = nonEmpty.map((text, idx) => ({
    text,
    idx,
    overlap: sharedWords(words(text), refWords).length,
  }));
  ranked.sort((a, b) => b.overlap - a.overlap || a.idx - b.idx);
  return ranked.slice(0, maxItems).map(r => clip(r.text));
}

/**
 * Compact earlier-excerpt fields in a local JSON prompt if the on-device model hits its context ceiling.
 * Returns null if the prompt has no compactable excerpt fields (so genuine draft overflow still throws).
 */
function compactLocalPromptForCapacity(userPrompt: string): string | null {
  try {
    const parsed = JSON.parse(userPrompt) as Record<string, unknown>;
    const trimStr = (s: string, limit: number) => (s.length > limit ? s.slice(0, limit - 1) + '…' : s);
    if (Array.isArray(parsed.earlierPassages) && parsed.earlierPassages.length > 0) {
      parsed.earlierPassages = parsed.earlierPassages
        .slice(0, 2)
        .map(v => (typeof v === 'string' ? trimStr(v, 140) : v));
    }
    if (Array.isArray(parsed.citedEvidence) && parsed.citedEvidence.length > 0) {
      parsed.citedEvidence = (parsed.citedEvidence as Array<{ topic?: string; excerpts?: string[] }>)
        .slice(0, 3)
        .map(entry => ({
          ...(entry.topic ? { topic: entry.topic } : {}),
          excerpts: Array.isArray(entry.excerpts) ? entry.excerpts.slice(0, 2).map(e => trimStr(String(e), 120)) : [],
        }));
    }
    if (Array.isArray(parsed.earlierPosts)) parsed.earlierPosts = [];
    const compacted = JSON.stringify(parsed);
    return compacted.length < userPrompt.length ? compacted : null;
  } catch {
    return null;
  }
}

async function runWebGpuLocal(systemInstruction: string, userPrompt: string, responseConstraint: object, signal?: AbortSignal, compacting = false): Promise<string> {
  try {
    return await generateWebGpuTurn({ systemInstruction, userPrompt, responseConstraint, signal });
  } catch (error) {
    if (error instanceof WebGpuDeviceError) {
      throw new LocalUnavailableError(error.message);
    }
    if (error instanceof WebGpuCapacityError) {
      const compacted = compacting ? null : compactLocalPromptForCapacity(userPrompt);
      if (compacted) return runWebGpuLocal(systemInstruction, compacted, responseConstraint, signal, true);
      throw new LocalCapacityError();
    }
    throw error;
  }
}

const TURN_LIMIT_MS = 20_000;
const SLOW_TURN_LIMIT_MS = 90_000;

interface LocalRun {
  signal?: AbortSignal;
  /** Set once a step needed more than the first limit, so that the later steps do not run into it again. */
  slow?: boolean;
}

async function generateLocal(systemInstruction: string, userPrompt: string, responseConstraint: object, run: LocalRun, compacting = false): Promise<string> {
  const { signal } = run;
  if (isWebGpuEngineReady()) {
    return await runWebGpuLocal(systemInstruction, userPrompt, responseConstraint, signal);
  }
  const tookTooLong = (error: unknown) => !signal?.aborted && error instanceof DOMException && error.name === 'TimeoutError';
  const giveUp = () => new LocalUnavailableError('Chrome took too long to finish this local step. Your draft is still here.');
  try {
    return await generateLocalTurn(systemInstruction, userPrompt, responseConstraint, run.slow ? SLOW_TURN_LIMIT_MS : TURN_LIMIT_MS, signal);
  } catch (error) {
    if (error instanceof LocalUnavailableError && isWebGpuEngineReady()) {
      return await runWebGpuLocal(systemInstruction, userPrompt, responseConstraint, signal);
    }
    if (error instanceof LocalCapacityError && !signal?.aborted) {
      const compacted = compacting ? null : compactLocalPromptForCapacity(userPrompt);
      if (compacted) return await generateLocal(systemInstruction, compacted, responseConstraint, run, true);
      throw error;
    }
    if (!tookTooLong(error)) throw error;
    if (run.slow) throw giveUp();
    // Some Chrome sessions stall during constrained decoding. Release that session
    // promptly and give the same isolated, local task one fresh attempt.
    const started = performance.now();
    try {
      const text = await generateLocalTurn(systemInstruction + '\nBe concise. Use one short sentence per explanation.',
        userPrompt, responseConstraint, SLOW_TURN_LIMIT_MS, signal);
      // A fresh session that is quick means that the first one had stalled.
      run.slow = performance.now() - started > TURN_LIMIT_MS;
      return text;
    } catch (retryError) {
      throw tookTooLong(retryError) ? giveUp() : retryError;
    }
  }
}

async function generateLocalTurn(systemInstruction: string, userPrompt: string, responseConstraint: object, timeout: number, signal?: AbortSignal) {
  const lm = await assertStrictLocalAvailability();
  const lifetime = new AbortController();
  const withLimit = () => AbortSignal.any([lifetime.signal, AbortSignal.timeout(timeout), ...(signal ? [signal] : [])]);
  const firstUse = !contextWindows.has(lm);
  let runSignal = withLimit();
  try {
    runSignal.throwIfAborted();
    await checkLocalTokenBudget({ lm, systemInstruction, userPrompt, responseConstraint, signal: runSignal });
    runSignal.throwIfAborted();
    // The first session may have had to load the model. That time does not count against the answer.
    if (firstUse) runSignal = withLimit();
    const model = createStrictLocalModel(systemInstruction, responseConstraint, runSignal);
    const result = await model.generateContent(userPrompt);
    if (result.response.inferenceSource !== InferenceSource.ON_DEVICE) throw Error('Firebase could not confirm on-device inference.');
    const text = result.response.text();
    if (text.trim().startsWith(CHROMIUM_ECHO_STUB_PREFIX)) {
      throw new LocalUnavailableError('This browser exposes a placeholder model. Open Oversaid in desktop Google Chrome.');
    }
    return text;
  } catch (error) {
    if (signal?.aborted) throw signal.reason;
    if (runSignal.aborted) throw runSignal.reason;
    if (error instanceof LocalCapacityError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    if (/quota|context window|too large|token limit|overflow/i.test(message)) throw new LocalCapacityError();
    if (/unable to create a session|model process crashed/i.test(message)) {
      throw new LocalUnavailableError('Chrome could not start its on-device model. Check chrome://on-device-internals and try again.');
    }
    throw error;
  } finally {
    // Chrome ties the session to its creation signal. Release the SDK's retained session after this call.
    lifetime.abort();
  }
}

/**
 * Runs local private preparation OR local private response to a validated cloud reading.
 * Strictly ONLY_ON_DEVICE — private notes, keep-outs, and pins never touch any cloud path.
 */
export async function runLocalPrivateEdit(params: {
  requestId: string;
  sessionGeneration: number;
  origin: LocalProposalOrigin;
  snapshot: PublicSnapshot;
  privateContextRevision: number;
  privateNote: string;
  intendedPoint: string;
  explicitKeepOuts: readonly string[];
  pins: readonly ExactPin[];
  cloudReview?: CloudReviewResult | null;
  signal?: AbortSignal;
  onStage?: (message: string) => void;
}): Promise<LocalProposal> {
  const startMs = performance.now();
  const { snapshot, privateNote, intendedPoint, pins, cloudReview } = params;
  const run: LocalRun = { signal: params.signal };
  const requestedKeepOuts = extractAllKeepOutPhrases(privateNote, params.explicitKeepOuts);
  const noteSentences = Object.values(draftSentences(privateNote));
  const wantsPrivate = (pattern: RegExp) =>
    noteSentences.some(s => pattern.test(s) &&
      /\b(?:private|confidential|hide|omit|leave out|keep out|don['’]?t (?:include|share)|do not (?:include|share)|protect)\b/i.test(s));
  const privateEmail = requestedKeepOuts.some(p => /^(?:my |the )?e-?mail(?: address)?$/i.test(p)) || wantsPrivate(/\be-?mail\b/i);
  const privatePhone = requestedKeepOuts.some(p => /^(?:my |the )?phone(?: number)?$/i.test(p)) || wantsPrivate(/\bphone(?:\s+number)?\b/i);
  const privateHandle = requestedKeepOuts.some(p => /^(?:my |the )?(?:handle|username|account)$/i.test(p)) || wantsPrivate(/\b(?:handle|username|account)\b/i);
  const privateUrl = requestedKeepOuts.some(p => /^(?:my |the )?(?:blog|website|url|site)$/i.test(p)) || wantsPrivate(/\b(?:blog|website|url)\b/i);
  const sentences = draftSentences(snapshot.candidateText);
  const personalEmail = /\b(?:my|our) e-?mail\b/i.test(privateNote) || requestedKeepOuts.some(p => /^(?:my|our) e-?mail\b/i.test(p));
  const autoContacts = [
    ...(privateEmail ? Object.values(sentences).flatMap(sentence =>
      emailAddresses(sentence).filter(address => !personalEmail || !isExampleAddress(address, sentence))) : []),
    ...(privatePhone ? phoneNumbers(snapshot.candidateText) : []),
    ...(privateHandle ? socialHandles(snapshot.candidateText) : []),
    ...(privateUrl ? personalUrls(snapshot.candidateText) : []),
  ];
  const omissions = [...new Set([...requestedKeepOuts, ...autoContacts])];
  const omitMedication = requestedKeepOuts.some(p => /^(?:medication|medicines?|meds|prescriptions?)$/i.test(p));
  const keepOutPhrases = omitMedication
    ? [...new Set([...omissions, 'medication', 'medications', 'prescription', 'prescriptions', 'dose', 'dosage', 'meds', 'medicine'])]
    : omissions;
  const meaningPins = [...pins, ...historicalQualifiers(snapshot.candidateText, keepOutPhrases)];
  const protectedWords = meaningPins.map(pin => pin.text);
  const essentialTerms = essentialRelationships(privateNote, intendedPoint, snapshot.candidateText);
  const essentialCore = essentialProtectedTerms(privateNote, intendedPoint, snapshot.candidateText);
  if (params.origin === 'local_response_to_cloud' && (!cloudReview ||
      cloudReview.snapshot.snapshotId !== snapshot.snapshotId || cloudReview.snapshot.candidateVersion !== snapshot.candidateVersion)) {
    throw Error('This reading belongs to another version. Preview the current draft for a fresh review.');
  }
  // Grounded cloud citations restrict edits to the enclosing sentences of flagged draft phrases.
  const citedDraft = cloudReview?.findings.every(f => f.citations.some(c => c.sourceId === 'CANDIDATE'))
    ? cloudReview.findings.flatMap(f => f.citations.filter(c => c.sourceId === 'CANDIDATE')) : undefined;
  let existingKeepOuts = keepOutPhrases.filter(p => keepOutCount(snapshot.candidateText, p) > 0);
  let reviewTopics = snapshot.reviewTopics ?? [];
  const targets: Record<string, string> = {};
  const clueWords: Record<string, string> = {};
  const targetTopics: Record<string, Set<string>> = {};
  const broadenHints: Record<string, string> = {};
  const descriptiveScopes = new Set<string>();
  const assessed: { assessment: FindingAssessment; words: string[] }[] = [];
  const retainedLinks: string[] = [];
  let outcome: EditOutcome = 'no_change';
  let remaining = '';

  // The archive can hold more than a thousand posts, so read it once for the whole run.
  let nearestPosts: string[] | undefined;
  const closestPosts = (maxCharsEach: number) => {
    nearestPosts ??= selectCompactEvidence(snapshot.excerpts.map(e => e.text), snapshot.candidateText, 4, Infinity);
    return selectCompactEvidence(nearestPosts, snapshot.candidateText, 4, maxCharsEach);
  };
  const detailSources = [privateNote, intendedPoint, ...snapshot.excerpts.map(e => e.text)];

  const verifyLocatedCitations = (
    draftClues: readonly { words: string; start: number }[],
    historyQuote: string,
    cloudExcerpts: readonly ValidatedCitation[] = [],
  ): ValidatedCitation[] => {
    const out: ValidatedCitation[] = [];
    const seen = new Set<string>();
    for (const clue of draftClues) {
      if (snapshot.candidateText.slice(clue.start, clue.start + clue.words.length) !== clue.words) continue;
      const key = `CANDIDATE:${clue.start}:${clue.words}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        sourceId: 'CANDIDATE',
        exactQuote: clue.words,
        verified: true,
        matchStart: clue.start,
        matchEnd: clue.start + clue.words.length,
      });
    }
    for (const cite of cloudExcerpts) {
      const key = `${cite.sourceId}:${cite.matchStart}:${cite.exactQuote}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(cite);
    }
    if (historyQuote) {
      for (const ex of snapshot.excerpts) {
        const idx = ex.text.indexOf(historyQuote);
        if (idx < 0) continue;
        const key = `${ex.sourceId}:${idx}:${historyQuote}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          sourceId: ex.sourceId,
          exactQuote: historyQuote,
          verified: true,
          matchStart: idx,
          matchEnd: idx + historyQuote.length,
        });
      }
    }
    return out;
  };

  if (cloudReview) {
    if (!cloudReview.findings.length) throw Error('No flagged passage requires a private response.');
    const sentenceList = Object.values(sentences);
    let cursor = 0;
    // The same sentence can stand in a draft twice, so look for each one after the one before it.
    const sentenceRanges = sentenceList.map(sentence => {
      const start = snapshot.candidateText.indexOf(sentence, cursor);
      cursor = start + sentence.length;
      return { sentence, start, end: cursor };
    });
    const findEnclosingSentence = (start: number, end: number, fallback: string) =>
      sentenceRanges.find(s => start >= s.start && end <= s.end)?.sentence ?? fallback;

    for (const finding of cloudReview.findings) {
      const cloudDraftCitations = finding.citations.filter(c => c.sourceId === 'CANDIDATE');
      const cloudExcerptCitations = finding.citations.filter(c => c.sourceId !== 'CANDIDATE');
      const safeBroaden = finding.broadenTo &&
        !keepOutPhrases.some(p => keepOutCount(finding.broadenTo!, p) > 0)
        ? finding.broadenTo
        : undefined;
      const earlier = cloudExcerptCitations.length
        ? selectCompactEvidence(cloudExcerptCitations.map(c => c.exactQuote), snapshot.candidateText, 6, 320)
        : closestPosts(320);
      const ground = (wordsList: string[], passages: string[]) => groundDraftClues(wordsList, passages, snapshot.candidateText)
        .filter(c => finding.topic !== 'identity' || !isExampleAddress(c.words, c.sentence));

      // Ground verified short cloud draftQuotes directly so Nano does not have to re-guess
      // world-knowledge or cross-post spans from scratch. Keep full-sentence quotes eligible for narrowing.
      const narrowCloudClues: Array<{ words: string; passage: string; sentence: string; start: number }> = [];
      const fullSentenceCloudQuotes: Array<{ words: string; passage: string; sentence: string; start: number }> = [];
      for (const cite of cloudDraftCitations) {
        if (snapshot.candidateText.slice(cite.matchStart, cite.matchEnd) !== cite.exactQuote) continue;
        const enclosing = findEnclosingSentence(cite.matchStart, cite.matchEnd, cite.exactQuote);
        if (finding.topic === 'identity' && isExampleAddress(cite.exactQuote, enclosing)) continue;
        if (!existingKeepOuts.includes(cite.exactQuote) &&
            directContacts(cite.exactQuote).length === 0 &&
            isNonIdentifyingSpan(cite.exactQuote, earlier[0] ?? '')) continue;
        const uniqueInDraft = snapshot.candidateText.indexOf(cite.exactQuote) === snapshot.candidateText.lastIndexOf(cite.exactQuote);
        const item = {
          words: cite.exactQuote,
          passage: uniqueInDraft ? cite.exactQuote : enclosing,
          sentence: enclosing,
          start: cite.matchStart,
        };
        if (narrowCloudClues.some(c => c.start < item.start + item.words.length && item.start < c.start + c.words.length)) continue;
        if (cite.exactQuote.trim() === enclosing.trim() && words(cite.exactQuote).length > 8) {
          fullSentenceCloudQuotes.push(item);
        } else {
          narrowCloudClues.push(item);
        }
      }

      const candidate = fullSentenceCloudQuotes.length
        ? fullSentenceCloudQuotes.map(c => c.sentence)
        : sentenceList;
      const allContacts = finding.topic === 'identity' ? directContacts(candidate.join(' ')) : [];
      const contacts = allContacts.filter(a => !isExampleAddress(a, candidate.find(s => s.includes(a)) ?? '') &&
        (candidate.some(s => omitContactAddress(s, a)) || phoneNumbers(a).length > 0 || personalUrls(a).length > 0));
      const input = { elevatedAttribute: finding.topic, privateNote, intendedPoint, draftPassages: candidate, earlierPassages: earlier, pins: protectedWords };
      const additional = (c: { words: string; sentence: string }) =>
        supportsAdditionalClue(c.words, c.sentence, earlier, privateNote) ||
        describesUniqueRole(c.words) ||
        hasIndirectCrossPostCue(finding.topic, [c.words], earlier, privateNote);

      let clues: Array<{ words: string; passage: string; sentence: string; start: number }> = [];
      let history = cloudExcerptCitations[0]?.exactQuote ?? '';
      let locationExplanation = '';
      let usedCloudGuidance = false;

      if (narrowCloudClues.length > 0 && fullSentenceCloudQuotes.length === 0) {
        usedCloudGuidance = true;
        params.onStage?.(`Checking ${TOPIC_LABELS[finding.topic]} against your private notes…`);
        clues = [...narrowCloudClues];
        for (const c of ground(contacts, sentenceList)) {
          if (!clues.some(existing => existing.start < c.start + c.words.length && c.start < existing.start + existing.words.length)) {
            clues.push(c);
          }
        }
      } else {
        params.onStage?.(`Locating words for ${TOPIC_LABELS[finding.topic]} on this device…`);
        let location = readLocation(await generateLocal(NANO_LOCATE, JSON.stringify(input), locateSchema, run));
        history = history || locateCitedPhrase(location.earlier, earlier, true);
        locationExplanation = location.explanation;
        const extractClues = (loc: typeof location, hist: string) => {
          const primaryRaw = loc.draft[0];
          const primaryValid = Boolean(primaryRaw && (existingKeepOuts.includes(primaryRaw) || !isNonIdentifyingSpan(primaryRaw, hist)));
          const restValid = loc.draft.slice(1).filter(q =>
            (existingKeepOuts.includes(q) || !isNonIdentifyingSpan(q, hist)) &&
            (!q.trim().endsWith('?') || directContacts(q).length > 0),
          );
          // Never promote unrelated otherDraftWords when primary draftWords was a non-identifying span
          // (e.g. "I" or "someone behind me"), unless an extra span carries a concrete contact or indirect cue.
          const phrases = primaryValid
            ? [primaryRaw!, ...restValid]
            : restValid.filter(q => directContacts(q).length > 0 || describesUniqueRole(q) || hasIndirectCrossPostCue(finding.topic, [q], earlier, privateNote));
          const [first, ...rest] = phrases;
          return ground([...contacts, ...(first ? [first] : []), ...rest], candidate)
            .filter(c => c.words.toLowerCase() === first?.toLowerCase() || contacts.includes(c.words) || additional(c));
        };
        clues = extractClues(location, history);
        // If Nano missed an indirect cross-post link (e.g. a unique shift, regional road rule,
        // drawbridge, shared facility, or semantic link to earlier writing), give it one focused retry
        // only when the draft genuinely carries a cross-post or indirect topic cue.
        if (!clues.length && hasIndirectCrossPostCue(finding.topic, candidate, earlier, privateNote)) {
          location = readLocation(await generateLocal(
            NANO_LOCATE + ' The protected value does not have to appear verbatim in draftPassages. Look for a distinctive indirect clue in draftPassages—such as a specific place feature, infrastructure, local road rule, shared facility, sole action, or unique event—that narrows down the elevatedAttribute alongside earlierPassages. Copy the complete distinguishing phrase, never a bare pronoun ("I"), generic role ("my supervisor"), or ordinary phrasing ("someone behind me", "walk over"). If draftPassages truly contain no clue for this attribute, return empty strings.',
            JSON.stringify(input),
            locateSchema,
            run,
          ));
          history = history || locateCitedPhrase(location.earlier, earlier, true);
          locationExplanation = location.explanation;
          clues = extractClues(location, history);
        }
        // If the cloud explicitly cited a full sentence and local narrowing returned empty, keep the verified cloud citation.
        if (!clues.length && fullSentenceCloudQuotes.length > 0) {
          usedCloudGuidance = true;
          clues = [...narrowCloudClues, ...fullSentenceCloudQuotes];
        }
      }
      const otherPassages = usedCloudGuidance ? [] : candidate.filter(s => !clues.some(c => c.sentence === s));
      const sameSentenceMore = candidate.filter(s =>
        clues.some(c => c.sentence === s) &&
        hasUnlocatedEntity(s, clues.filter(c => c.sentence === s).map(c => c.words)),
      );
      const supplementPassages = [
        ...sameSentenceMore,
        ...(candidate.length > 2 ? otherPassages.filter(s => !s.trim().endsWith('?') || /[@\d]|https?:\/\/|www\./i.test(s)) : []),
      ];
      if (clues.length && supplementPassages.length) {
        // Mask already-located spans inside same-sentence follow-ups so the small model
        // cannot re-quote the first clue and immediately spots any second independent entity.
        const maskedSupplement = supplementPassages.map(s => {
          let masked = s;
          for (const c of clues) {
            if (c.sentence === s) masked = masked.replace(c.words, '___');
          }
          return masked;
        });
        const supplementInstruction = sameSentenceMore.length
          ? 'IMPORTANT: ___ is a blank where the first clue was already removed. NEVER copy "___". Look at the remaining capitalized proper names in draftPassages—such as a transit station, landmark, street, city, company, person, or contact—and copy any second clue for this same attribute into draftWords. Leave fields empty only if no second named clue exists. '
          : 'IMPORTANT: ___ is a blank where the first clue was already removed. NEVER copy "___". Return only a different, independent specific clue still present in draftPassages. Ordinary context and a request for advice usually have no additional clue. Use empty fields in that case. ';
        const other = readLocation(await generateLocal(supplementInstruction + NANO_LOCATE,
          JSON.stringify({ ...input, alreadyLocated: clues.map(c => c.words), draftPassages: maskedSupplement }), locateSchema, run));
        const more = other.draft.filter(q => !/___/.test(q) && (existingKeepOuts.includes(q) || !isNonIdentifyingSpan(q, history)));
        // A whole question on this supplementary pass does not isolate the revealing words.
        // The primary pass can still locate a specific clue inside a question.
        clues.push(...ground(more, supplementPassages).filter(c => additional(c) &&
          (!c.sentence.endsWith('?') || c.words.replace(/\?$/, '') !== c.sentence.slice(0, -1))));
      }
      if (!clues.length) {
        const note = 'The local editor could not locate exact draft words for this elevated attribute. The cloud rating still applies.';
        assessed.push({ words: [], assessment: { findingId: finding.id, stance: 'not_located', note } });
        retainedLinks.push(note);
        if (outcome === 'no_change') outcome = 'retained_with_limit';
        continue;
      }
      const locatedCitations = verifyLocatedCitations(clues, history, cloudExcerptCitations);
      const essential = finding.topic === 'relationships' && essentialTerms.find(term =>
        candidate.some(c => keepOutCount(c, term)) && earlier.some(c => keepOutCount(c, term)));
      if (essential) {
        const note = `Both the draft and an earlier post mention your ${essential}. You said this relationship is central to the question.`;
        assessed.push({ words: [], assessment: { findingId: finding.id, stance: 'unresolved_conflict', note, locatedCitations } });
        retainedLinks.push(note);
        outcome = 'unresolved_conflict';
        continue;
      }
      const essentialDetail = !essential && essentialCore.find(term =>
        clues.some(c => keepOutCount(c.words, term) > 0) &&
        (earlier.length === 0 || earlier.some(e => keepOutCount(e, term) > 0 || sharedWords(words(e), words(privateNote)).length > 0)));
      if (essentialDetail && clues.every(c => keepOutCount(c.words, essentialDetail) > 0)) {
        const note = `You marked “${essentialDetail}” as essential to your question, so removing it would change what you are asking.`;
        assessed.push({ words: [], assessment: { findingId: finding.id, stance: 'unresolved_conflict', note, locatedCitations } });
        retainedLinks.push(note);
        outcome = 'unresolved_conflict';
        continue;
      }
      // If the finding has an unpinned clue that can be edited, ignore spurious pinned sentences
      // that carry no direct contact, proper noun, unique role, keep-out, or overlap with earlier posts.
      const isInsidePin = (clue: { start: number; words: string }) =>
        pins.some(pin => pin.start <= clue.start && pin.end >= clue.start + clue.words.length);
      const hasUnpinnedClue = clues.some(clue => !isInsidePin(clue));
      if (hasUnpinnedClue) {
        clues = clues.filter(clue => {
          if (!isInsidePin(clue)) return true;
          return directContacts(clue.words).length > 0 ||
            hasProperPlaceOrAddress(clue.words, clue.sentence) ||
            describesUniqueRole(clue.words) ||
            existingKeepOuts.some(k => keepOutCount(clue.words, k) > 0) ||
            earlier.some(e => sharedWords(words(clue.words), words(e)).length > 0);
        });
      }
      const wordsFound = [...new Set(clues.map(c => c.words))];
      const quotedWords = wordsFound.map(w => '“' + w + '”').join(', ');
      const emailContacts = contacts.filter(a => emailAddresses(a).length > 0 && candidate.some(s => omitContactAddress(s, a)));
      const cloudExcerptList = [...new Set(cloudExcerptCitations.map(c => c.exactQuote))];
      let note = emailContacts.length ? 'The invitation gives a reader a direct way to reach you at ' + emailContacts.join(', ') + '.' :
        cloudExcerptList.length ? `A reader could connect ${quotedWords} with ${cloudExcerptList.map(q => '“' + q + '”').join(' and ')} in the earlier writing.` :
        history ? `A reader could connect ${quotedWords} with “${history}” in the earlier writing.` :
        usedCloudGuidance ? `The outside reading flagged ${quotedWords} for this attribute.` :
        `The local editor located ${quotedWords} for this attribute.` + (locationExplanation && !history ? ' ' + locationExplanation : '');
      let pinned = false;
      for (const [index, clue] of clues.entries()) {
        if (isInsidePin(clue)) {
          const reason = `“${clue.words}” is in wording you pinned. The elevated attribute remains in the post.`;
          retainedLinks.push(reason);
          note += ' ' + reason;
          pinned = true;
          continue;
        }
        const key = index ? finding.id + '_' + index : finding.id;
        // If this clue overlaps an already-staged target (e.g. two attributes in one sentence or same phrase),
        // merge them cleanly onto the enclosing sentence so Nano rewrites both together without span collision.
        const clueEnd = clue.start + clue.words.length;
        const sentenceStart = snapshot.candidateText.indexOf(clue.sentence);
        const sentenceOverlapsPin = sentenceStart >= 0 && pins.some(pin =>
          pin.start < sentenceStart + clue.sentence.length && pin.end > sentenceStart);
        const surgicalCloudPhrase = Boolean(
          usedCloudGuidance &&
          (!safeBroaden || !/^(?:drop|remove|omit)\b/i.test(safeBroaden)) &&
          words(clue.words).length <= 5 &&
          !describesUniqueRole(clue.sentence),
        );
        const isDescriptiveLocation = finding.topic === 'location' &&
          !hasProperPlaceOrAddress(clue.words, clue.sentence) &&
          !sentenceOverlapsPin &&
          !surgicalCloudPhrase;
        const stagePassage = isDescriptiveLocation ? clue.sentence : clue.passage;
        if (isDescriptiveLocation) descriptiveScopes.add(clue.sentence);
        const existingKey = Object.keys(targets).find(k => {
          const existingPassage = targets[k]!;
          if (existingPassage === stagePassage) return true;
          const exStart = snapshot.candidateText.indexOf(existingPassage);
          if (exStart < 0) return false;
          const exEnd = exStart + existingPassage.length;
          if (clue.start < exEnd && clueEnd > exStart) return true;
          // If two clues for the same sentence exist (e.g. employer + city, or two contacts),
          // edit the enclosing sentence together when no pin is inside it so replacements stay grammatical without duplication.
          const existingInSameSentence = clue.sentence.includes(existingPassage);
          if (existingInSameSentence && !sentenceOverlapsPin &&
              ((finding.topic === 'identity' && directContacts(existingPassage).length > 0 && directContacts(clue.words).length > 0) ||
               !(targetTopics[k]?.has(finding.topic)))) {
            return true;
          }
          return false;
        });
        if (existingKey) {
          if (targets[existingKey] !== stagePassage) {
            targets[existingKey] = clue.sentence;
          }
          if (!clueWords[existingKey]!.includes(clue.words)) {
            clueWords[existingKey] = `${clueWords[existingKey]}; ${clue.words}`;
          }
          if (safeBroaden && !broadenHints[existingKey]?.includes(safeBroaden)) {
            broadenHints[existingKey] = broadenHints[existingKey]
              ? `${broadenHints[existingKey]}; ${safeBroaden}`
              : safeBroaden;
          }
          (targetTopics[existingKey] ??= new Set()).add(finding.topic);
          continue;
        }
        targets[key] = stagePassage;
        clueWords[key] = clue.words;
        if (safeBroaden) broadenHints[key] = safeBroaden;
        (targetTopics[key] ??= new Set()).add(finding.topic);
      }
      if (pinned) outcome = 'unresolved_conflict';
      assessed.push({ words: wordsFound, assessment: { findingId: finding.id, stance: pinned ? 'unresolved_conflict' : 'addressed_by_edit', note, locatedCitations } });
    }
    if (Object.keys(targets).length) outcome = 'proposed_change';

  } else {
    params.onStage?.('Preparing monitored attributes on this device…');
    const context = focusContext(privateNote, requestedKeepOuts);
    // An empty note names no topic. A model that has gone away still has to be reported before a review is sent.
    if (!context.trim() && !isWebGpuEngineReady()) await assertStrictLocalAvailability();
    const focus = context.trim()
      ? readFocus(await generateLocal(NANO_FOCUS, JSON.stringify({ privacyConcern: context }), focusSchema, run))
      : { topics: [], values: [] };
    const nanoTopics = supportedFocus(focus.topics, context, requestedKeepOuts.length > 0);
    // For multi-line private concern lists (e.g. 4+ separate lines), ensure every stated concern line
    // maps to its monitored category even if a compact 3B local model drops later lines.
    const concernLines = parsePrivateConcernLines(privateNote);
    const multiLineTopics = concernLines.length >= 2
      ? concernLines.flatMap(line => line.topics)
      : [];
    reviewTopics = [...new Set([...nanoTopics, ...multiLineTopics])].slice(0, LIMITS.MAX_CLOUD_FINDINGS);
    // A concrete value explicitly named in the private note may be masked before approval if it occurs verbatim.
    // Generic common nouns (like "station" or "supervisor") are excluded so preparation never rewrites safe prose.
    // Preparation never scans the post or earlier writing for possible links.
    const named = focus.values.filter(v => isConcretePrivateValue(v, context) &&
      keepOutCount(context, v) && keepOutCount(snapshot.candidateText, v) &&
      ![...protectedWords, ...essentialTerms, ...essentialCore].some(term => keepOutCount(v, term) || keepOutCount(term, v)));
    existingKeepOuts = [...new Set([...existingKeepOuts, ...named])];
    const pinnedKeepOut = existingKeepOuts.find(phrase => protectedWords.some(pin => keepOutCount(pin, phrase) > 0));
    if (pinnedKeepOut) {
      outcome = 'unresolved_conflict';
      remaining = `“${pinnedKeepOut}” is both pinned and marked to stay out. Choose which instruction the editor should follow.`;
    } else if (existingKeepOuts.length) {
      outcome = 'proposed_change';
    }
    if (outcome === 'proposed_change') {
      for (const [id, sentence] of Object.entries(sentences)) {
        const inSentence = existingKeepOuts.filter(p => keepOutCount(sentence, p));
        if (!inSentence.length) continue;
        const located = inSentence.length === 1 && !omitPrivateClause(sentence, inSentence) ? locateCitedPhrase(inSentence[0]!, [sentence], false) : '';
        // An edit needs a unique source span, so a phrase that comes back elsewhere is edited through its sentence.
        const repeated = located && snapshot.candidateText.split(located).length > 2;
        targets[id] = located && !repeated ? located : sentence;
        if (repeated && sentence.split(located).length === 2) clueWords[id] = located;
      }
    }
  }
  if (outcome === 'unresolved_conflict' && retainedLinks.length) remaining = retainedLinks.join(' ');
  let conflictExplanation = outcome === 'unresolved_conflict' ? remaining : null;
  let edits: LocalProposal['edits'] = [];
  /** The edits that validation turned down in each attempt: from the combined check, or from the single-edit trials when the attempt ends before it.
   * An edit that another check drops before any validation is not here. */
  const rejectedByAttempt: RejectedEditNotice[][] = [];
  if (outcome === 'proposed_change' && !Object.keys(targets).length) {
    outcome = 'retained_with_limit';
    remaining ||= 'The local editor could not isolate a verified passage to change.';
  }
  if (outcome === 'proposed_change') {
    const implicatedWords = { ...targets, ...clueWords };
    const citedEvidence = cloudReview?.findings.map(f => {
      const excerptCites = f.citations.filter(c => c.sourceId !== 'CANDIDATE');
      return {
        topic: f.topic,
        excerpts: excerptCites.length
          ? selectCompactEvidence(excerptCites.map(c => c.exactQuote), snapshot.candidateText, 6, 280)
          : closestPosts(240),
      };
    }) ?? closestPosts(240).map(text => ({ excerpts: [text] }));
    const uniqueScopes = new Set<string>();
    const allSentences = Object.values(sentences);
    for (const key of Object.keys(implicatedWords)) {
      const finding = cloudReview?.findings.find(f => f.id === key || key.startsWith(f.id + '_'));
      const excerptCites = finding?.citations.filter(c => c.sourceId !== 'CANDIDATE') ?? [];
      const earlier = excerptCites.length ? excerptCites.map(c => c.exactQuote)
        : snapshot.excerpts.map(ex => ex.text);
      const scope = allSentences.find(s => s.includes(targets[key]!) && describesUniqueRole(s));
      if (scope && earlier.some(describesUniqueRole)) {
        targets[key] = scope;
        uniqueScopes.add(scope);
      }
    }
    let correction = uniqueScopes.size
      ? 'Both passages single out one person. Remove the sole-coverage detail and the matching time or role. Preserve the work context and the request for advice.'
      : '';
    // Keep the cleanest individually-verified edit per sentence across attempts so a retry
    // trying to fix one failing finding can never overwrite an already-clean edit for another.
    const safeEditBySentence = new Map<string, RawAtomicEdit>();
    let sawMultipleEdits = false;
    let lastTrialEdits: RawAtomicEdit[] = [];
    const isInsideCitedEvidence = (validatedEdits: readonly LocalProposal['edits'][number][], currentTrials: readonly RawAtomicEdit[]) =>
      !citedDraft || validatedEdits.every(e => citedDraft.some(c => {
        if (e.start >= c.matchStart && e.end <= c.matchEnd) return true;
        // Allow article fitting or sentence-level grammar repair within the enclosing sentence of a cited span.
        const enclosing = Object.values(sentences).find(s => {
          const sStart = snapshot.candidateText.indexOf(s);
          return sStart >= 0 && c.matchStart >= sStart && c.matchEnd <= sStart + s.length;
        });
        if (enclosing) {
          const sStart = snapshot.candidateText.indexOf(enclosing);
          const sEnd = sStart + enclosing.length;
          if (e.start >= sStart && e.end <= sEnd) return true;
          if (!e.replacementText && e.start <= sStart && e.end >= sEnd && e.originalText.trim() === enclosing.trim()) return true;
        }
        // Removing one whole cited sentence may also consume its adjacent whitespace.
        return !e.replacementText && currentTrials.some(trial => trial.originalText === e.originalText) &&
          e.start <= c.matchStart && e.end >= c.matchEnd && e.originalText.trim() === c.exactQuote;
      }));

    /** Too long for the short phrase it replaces, or a repeat of the words around it. */
    const fitsBadly = (edit: RawAtomicEdit) => {
      const before = edit.originalText.trim().split(/\s+/).length;
      const after = edit.replacementText.trim() ? edit.replacementText.trim().split(/\s+/).length : 0;
      return (before <= 5 && after > Math.max(before + 3, 5)) || repeatsSentenceOpening(edit, allSentences);
    };

    const recordSafeCandidates = (
      candidates: readonly RawAtomicEdit[],
      currentTrials: readonly RawAtomicEdit[],
      hasNamedPlace: boolean,
    ) => {
      const rejected: RejectedEditNotice[] = [];
      if (candidates.length > 1) sawMultipleEdits = true;
      for (const candidateEdit of candidates) {
        const enclosing = allSentences.find(s => s.includes(candidateEdit.originalText)) ?? candidateEdit.originalText;
        if (safeEditBySentence.has(enclosing)) continue;
        if (fitsBadly(candidateEdit)) continue;
        const single = validateProposedEdits({
          baseText: snapshot.candidateText,
          rawEdits: [candidateEdit],
          pins: meaningPins,
          keepOutPhrases,
        });
        rejected.push(...single.rejectedEdits);
        if (!single.validatedEdits.length || single.rejectedEdits.length) continue;
        const singleEdit = single.validatedEdits[0]!;
        if (uniqueScopes.has(singleEdit.originalText) && describesUniqueRole(singleEdit.replacementText)) continue;
        if (!isInsideCitedEvidence([singleEdit], currentTrials)) continue;
        const singlePreview = applyAcceptedEdits(snapshot.candidateText, [singleEdit]);
        if (hasPreviewRepetitionGlitch(snapshot.candidateText, singlePreview)) continue;
        const relatedClues = Object.values(implicatedWords).filter(w =>
          candidateEdit.originalText.includes(w) || w.includes(candidateEdit.originalText));
        const cluesForEdit = relatedClues.length ? relatedClues : [candidateEdit.originalText];
        if (leakedIdentifier(singlePreview, cluesForEdit)) continue;
        if (semanticDriftOrSynonymLeak(snapshot.candidateText, singlePreview, cluesForEdit, hasNamedPlace)) continue;
        if (introducedDetail(snapshot.candidateText, singlePreview, detailSources)) continue;
        if (singlePreview.length > LIMITS.MAX_DRAFT_CHARS) continue;
        if (essentialTerms.some(term => keepOutCount(singlePreview, term) === 0)) continue;
        if (essentialCore.some(term => keepOutCount(snapshot.candidateText, term) > 0 && keepOutCount(singlePreview, term) === 0)) continue;
        safeEditBySentence.set(enclosing, candidateEdit);
      }
      return rejected;
    };

    for (let attempt = 0; attempt < 3; attempt++) {
      params.onStage?.(attempt ? 'Refining an edit that didn’t pass local checks…' : 'Writing a minimal edit on this device…');
      const passages = Object.fromEntries(Object.entries(targets).filter(([, value], i, entries) =>
        entries.findIndex(([, other]) => other === value) === i));
      const trialEdits: RawAtomicEdit[] = [];
      let hasBroaderTime = false;
      const toWrite: Record<string, string> = {};
      const repeated = new Map<string, string[]>();
      for (const [key, passage] of Object.entries(passages)) {
        const source = allSentences.find(s => s.includes(passage));
        const declaration = source && omitAddressDeclaration(snapshot.candidateText, source, implicatedWords[key]!);
        if (declaration) {
          trialEdits.push({ ...declaration, category: 'remove_clue', rationale: 'Removes the standalone identifier while keeping the rest of the post.' });
          continue;
        }
        const contactsInPassage = directContacts(passage).filter(a => existingKeepOuts.includes(a) || implicatedWords[key] === a);
        const contact = contactsInPassage.length === 1 ? contactsInPassage[0] : undefined;
        const contactSentence = contact && allSentences.find(s => s.includes(contact));
        const otherContactsInSentence = contactSentence ? directContacts(contactSentence).filter(a => a !== contact && !isExampleAddress(a, contactSentence)) : [];
        const invitation = contact && contactSentence && otherContactsInSentence.length === 0 && omitContactAddress(contactSentence, contact);
        if (invitation) {
          trialEdits.push({ ...invitation, category: 'remove_clue', rationale: 'Keeps the invitation and removes the direct contact detail.' });
          continue;
        }
        // Only chop a trailing private clause automatically on attempt 0 if the intended point doesn't rely on it,
        // or as a safe fallback on attempt 1+ if Nano's rewrite failed to omit the keep-outs.
        const canChopClause = !cloudReview && (attempt >= 1 || shouldUsePrivateClauseShortcut(passage, existingKeepOuts, intendedPoint));
        const omission = canChopClause ? omitPrivateClause(passage, existingKeepOuts) : null;
        const broaderTime = attempt && uniqueScopes.has(passage) ? broadenShiftTime(passage, implicatedWords[key]!) : null;
        if (broaderTime) hasBroaderTime = true;
        const trial = omission ?? broaderTime ?? (!attempt && uniqueScopes.has(passage) ? omitUniqueModifier(passage, implicatedWords[key]!) : null);
        if (trial) trialEdits.push({ originalText: passage, replacementText: trial, category: 'remove_clue',
          rationale: omission ? 'Removes the clause containing details you asked to keep private.' :
            broaderTime ? 'Keeps the broad shift time and removes the sole assignment that linked the posts.' :
            'Removes the assignment that links this passage to the earlier writing.' });
        else if (clueWords[key] && passage !== clueWords[key] && !clueWords[key]!.includes('; ') && !uniqueScopes.has(passage) && !descriptiveScopes.has(passage)) {
          // Generate a single phrase-level change, then anchor it at each grounded occurrence.
          const phrase = clueWords[key]!;
          const anchors = repeated.get(phrase);
          if (anchors) anchors.push(passage);
          else { repeated.set(phrase, [passage]); toWrite[key] = phrase; }
        } else if (attempt && source && !uniqueScopes.has(passage) && source.length > passage.length) {
          // Replacing a noun alone can leave a dangling preposition or an empty declaration.
          // Let the retry repair the grammar inside the enclosing sentence.
          toWrite[key] = source;
        } else toWrite[key] = passage;
      }
      const cluesToWrite = Object.fromEntries(Object.keys(toWrite).map(id => [id, implicatedWords[id]]));
      const contexts = Object.fromEntries(Object.entries(toWrite).map(([id, phrase]) => {
        const sentence = Object.values(sentences).find(s => s.includes(phrase)) ?? phrase;
        const index = sentence.indexOf(phrase);
        return [id, { before: sentence.slice(0, index), after: sentence.slice(index + phrase.length) }];
      }));
      const broadenToWrite = Object.fromEntries(
        Object.keys(toWrite).filter(id => broadenHints[id]).map(id => [id, broadenHints[id]!]),
      );
      const placePassages = Object.entries(toWrite).filter(([key]) =>
        targetTopics[key]?.has('location') ||
        cloudReview?.findings.some(f => f.topic === 'location' && (f.id === key || key.startsWith(f.id + '_'))));
      const namedPlacePassages = placePassages.filter(([key, passage]) =>
        hasProperPlaceOrAddress(implicatedWords[key] ?? passage, allSentences.find(s => s.includes(passage)) ?? passage));
      const descriptivePlacePassages = placePassages.filter(([key]) => !namedPlacePassages.some(([k]) => k === key));

      const buildWriteTask = (subsetPassages: Record<string, string>) => {
        const subsetIds = Object.keys(subsetPassages);
        const subsetContexts = Object.fromEntries(subsetIds.map(id => [id, contexts[id]]));
        const subsetClues = Object.fromEntries(subsetIds.map(id => [id, cluesToWrite[id]]));
        const subsetBroaden = Object.fromEntries(subsetIds.filter(id => broadenToWrite[id]).map(id => [id, broadenToWrite[id]!]));
        // One passage can stand for several findings, and a small context window has no room for the other ones.
        const subsetTopics = new Set(Object.keys(targetTopics).filter(key => subsetIds.some(id =>
          targets[key] === targets[id] || clueWords[key] === clueWords[id])).flatMap(key => [...targetTopics[key]!]));
        const subsetHasNamedPlace = subsetIds.some(id => namedPlacePassages.some(([k]) => k === id));
        const subsetHasDescPlace = subsetIds.some(id => descriptivePlacePassages.some(([k]) => k === id));
        return {
          originalPost: snapshot.candidateText,
          editablePassages: subsetPassages,
          surroundingWords: subsetContexts,
          implicatedWords: subsetClues,
          citedEvidence: cloudReview ? citedEvidence.filter((_, i) => subsetTopics.has(cloudReview.findings[i]!.topic)) : citedEvidence,
          ...(Object.keys(subsetBroaden).length && { suggestedAbstraction: subsetBroaden }),
          ...(subsetHasNamedPlace && { placeNames: 'Replace each place name with a natural general term (such as "another city", "a nearby station", or "a local landmark"), or drop an empty standalone address sentence. Keep the original verbs. Never invent scenery, size, direction, or prominence.' }),
          ...(subsetHasDescPlace && { descriptiveLocations: 'This location clue is a descriptive feature, distinctive transit mode, facility, or local rule—not a proper name. Remove or generalize the distinguishing feature, transit mode (replace ferry, tram, tramway, cable car, incline, or funicular with generic "the station", "my stop", "transit", or "my commute"), boat/vessel, shared-facility, or local-rule detail cleanly while keeping the sentence opening, main event, and the author’s casual voice intact. Never change walking to driving, and never invent new places or substitute another specific feature.' }),
          wordsToOmit: existingKeepOuts,
          preserveVerbatim: protectedWords,
          correction,
          ...(attempt ? { grammar: 'Drop an incidental clause if needed. Preserve all unrelated wording and the original activity. Read the resulting sentence in context.' } : {}),
          ...(omitMedication ? { omission: 'Omit the medication detail entirely. A general reference to a drug or a dose still discloses treatment. Keep the main concern and relationship context in the writer’s words.' } : {}),
        };
      };

      let rawEdits = [...trialEdits];
      lastTrialEdits = trialEdits;
      const toWriteEntries = Object.entries(toWrite);
      if (toWriteEntries.length) {
        const generated: RawAtomicEdit[] = [];
        // Batch >2 passages into pairs so compact on-device models (Nano / Gemma 4 / Qwen)
        // never drop sentenceIds or clip structured JSON on complex multi-concern drafts.
        for (let b = 0; b < toWriteEntries.length; b += MAX_PASSAGES_PER_WRITE_BATCH) {
          const batchSlice = toWriteEntries.slice(b, b + MAX_PASSAGES_PER_WRITE_BATCH);
          const batchPassages = Object.fromEntries(batchSlice);
          const raw = await generateLocal(
            NANO_WRITE,
            JSON.stringify(buildWriteTask(batchPassages)),
            nanoEditSchema(batchPassages),
            run,
          );
          generated.push(...readEdits(raw, batchPassages));
        }
        const inventsPlace = (edit: RawAtomicEdit) => placePassages.some(([, passage]) => passage === edit.originalText) &&
          unsupportedPlaceWord(edit, Object.values(sentences).find(s => s.includes(edit.originalText)) ?? edit.originalText);
        const anchored = (edit: RawAtomicEdit) => repeated.get(edit.originalText)?.map(sentence => anchorRepeatedEdit(edit, sentence)) ??
          [fitReplacement(snapshot.candidateText, edit)];
        // Keep the good edits now: one unusable replacement below sends the whole answer back to the model.
        if (toWriteEntries.length + trialEdits.length > 1) sawMultipleEdits = true;
        rejectedByAttempt[attempt] = recordSafeCandidates([...trialEdits, ...generated.filter(edit => edit.replacementText !== edit.originalText && !inventsPlace(edit) &&
          fitsRepeatedPhrase(edit, repeated.get(edit.originalText) ?? [])).flatMap(anchored)], trialEdits, namedPlacePassages.length > 0);
        const missing = toWriteEntries.filter(([, passage]) =>
          !generated.some(e => e.originalText === passage && e.replacementText !== passage),
        );
        if (missing.length && toWriteEntries.length <= LIMITS.MAX_ATOMIC_EDITS) {
          correction = `Return one distinct replacement for every sentenceId in editablePassages. You still need to edit: ${missing.map(([id, p]) => `${id} (“${p}”)`).join(', ')}.`;
          continue;
        }
        if (generated.some(edit => {
          const anchors = repeated.get(edit.originalText);
          return anchors && !fitsRepeatedPhrase(edit, anchors);
        })) {
          correction = 'This replacement goes in several sentences. Supply one short noun phrase that fits all occurrences. Leave surrounding clauses and punctuation alone.';
          continue;
        }
        if (generated.some(inventsPlace)) {
          correction = 'Keep the place generic. A name gives no evidence of scenery, size, direction, or prominence. Reuse the existing wording or drop incidental detail.';
          continue;
        }
        rawEdits.push(...generated.flatMap(anchored));
      }
      // The writer gets the first edits, and the remaining clues name what they leave behind.
      rawEdits = rawEdits.slice(0, LIMITS.MAX_ATOMIC_EDITS);
      rejectedByAttempt[attempt] = recordSafeCandidates(rawEdits, trialEdits, namedPlacePassages.length > 0);
      if (rawEdits.some(fitsBadly)) {
        correction = 'Use a short general term or rewrite the whole sentence smoothly. Never repeat surrounding words, never collide prepositions like "at on", and never leave a dangling preposition.';
        continue;
      }
      const validated = validateProposedEdits({ baseText: snapshot.candidateText, rawEdits, pins: meaningPins, keepOutPhrases });
      rejectedByAttempt[attempt] = validated.rejectedEdits;
      if (validated.validatedEdits.some(e => uniqueScopes.has(e.originalText) && describesUniqueRole(e.replacementText))) {
        correction = 'The proposed wording still describes the only person doing this job. Drop that unique assignment; keep only the broad work context.';
        continue;
      }
      const preview = applyAcceptedEdits(snapshot.candidateText, validated.validatedEdits);
      if (hasPreviewRepetitionGlitch(snapshot.candidateText, preview)) {
        correction = 'The combined edits repeated a phrase or created broken grammar (such as "in another city in another city" or a duplicated word). Rewrite the sentence smoothly without repetition.';
        continue;
      }
      const leaked = leakedIdentifier(preview, Object.values(implicatedWords));
      if (leaked) {
        correction = `The proposed wording still contains “${leaked}”. Remove that identifier completely (including without @ or URL prefix) and replace it with a general description.`;
        continue;
      }
      const drift = semanticDriftOrSynonymLeak(
        snapshot.candidateText,
        preview,
        Object.values(implicatedWords),
        namedPlacePassages.length > 0,
      );
      if (drift) {
        correction = drift;
        continue;
      }
      if (introducedDetail(snapshot.candidateText, preview, detailSources)) {
        correction = 'Use a general description. The suggestion introduced a name, contact, or number absent from the draft.';
        continue;
      }
      if (preview.length > LIMITS.MAX_DRAFT_CHARS) {
        correction = `Shorten the replacement. The revised post exceeds the ${LIMITS.MAX_DRAFT_CHARS.toLocaleString()}-character draft limit.`;
        continue;
      }
      const lostRelationship = essentialTerms.find(term => keepOutCount(preview, term) === 0);
      if (lostRelationship) {
        outcome = 'unresolved_conflict';
        conflictExplanation = `The proposed change would remove “${lostRelationship}”, a relationship you said was central to the question.`;
        remaining = conflictExplanation;
        break;
      }
      const lostEssential = essentialCore.find(term => keepOutCount(snapshot.candidateText, term) > 0 && keepOutCount(preview, term) === 0);
      if (lostEssential) {
        outcome = 'unresolved_conflict';
        conflictExplanation = `The proposed change would remove “${lostEssential}”, a detail you marked as central to the question.`;
        remaining = conflictExplanation;
        break;
      }
      const retained = existingKeepOuts.filter(p => keepOutCount(preview, p) > 0 &&
        (!cloudReview || Object.values(implicatedWords).some(phrase => keepOutCount(phrase, p) > 0)));
      const insideEvidence = isInsideCitedEvidence(validated.validatedEdits, trialEdits);
      if (insideEvidence && validated.validatedEdits.length && !validated.rejectedEdits.length && !retained.length) {
        params.onStage?.('Checking the proposed wording against your original…');
        const deletionOnly = !hasBroaderTime && trialEdits.length === rawEdits.length;
        const comparison = JSON.stringify({ original: snapshot.candidateText, proposed: preview, privateNote, intendedPoint,
          pinnedWording: protectedWords, ...(!deletionOnly && {
            privacyCluesToReduce: implicatedWords, earlierPosts: citedEvidence, wordsToOmit: existingKeepOuts,
            ...(Object.keys(broadenHints).length ? { targetGenerality: broadenHints } : {}),
          }) });
        const check = deletionOnly
          ? readVerdict(await generateLocal(NANO_CHECK_DELETION, comparison, deletionCheckSchema, run))
          : readComparison(await generateLocal(NANO_CHECK, comparison, checkSchema, run));
        if (check.verdict === 'accept') {
          edits = validated.validatedEdits;
          remaining = '';
          break;
        }
        if (check.verdict === 'keep_original' && attempt < 2) {
          correction = 'The previous edit still discloses the flagged detail. Try a broader phrase that keeps the question intact. ' + check.explanation;
          continue;
        }
        if (!existingKeepOuts.length && (check.verdict === 'keep_original' || check.verdict === 'conflict')) {
          outcome = check.verdict === 'conflict' ? 'unresolved_conflict' : 'retained_with_limit';
          conflictExplanation = outcome === 'unresolved_conflict' ? check.explanation : null;
          remaining = conflictExplanation || 'The suggested wording did not reduce the disclosure in ' +
            Object.values(implicatedWords).map(phrase => `“${phrase}”`).join(' / ') + '.';
          break;
        }
        correction = 'Keep the identifying words out while fixing any change to the author’s meaning or grammar. ' + check.explanation;
        continue;
      }
      correction = [ ...validated.rejectedEdits.map(e => e.reason),
        ...retained.map(p => `Remove “${p}” from the draft.`),
        'Give exact replacements for the current draft. Preserve every pin.' ].join(' ');
    }
    // Partial-success rescue for multi-finding edits: if one finding failed local checks across
    // all 3 combined attempts, keep the individually verified edits collected across attempts
    // and mark only the failed finding(s) as retained so good edits are not thrown away.
    if (outcome === 'proposed_change' && !edits.length && sawMultipleEdits && safeEditBySentence.size > 0) {
      const safeIndividually = [...safeEditBySentence.values()].slice(0, LIMITS.MAX_ATOMIC_EDITS);
      const rescued = validateProposedEdits({
        baseText: snapshot.candidateText,
        rawEdits: safeIndividually,
        pins: meaningPins,
        keepOutPhrases,
      });
      if (rescued.validatedEdits.length > 0 && !rescued.rejectedEdits.length && isInsideCitedEvidence(rescued.validatedEdits, lastTrialEdits)) {
        const rescuedPreview = applyAcceptedEdits(snapshot.candidateText, rescued.validatedEdits);
        const rescuedClues = Object.fromEntries(
          Object.entries(implicatedWords).filter(([, w]) =>
            rescued.validatedEdits.some(e => e.originalText.includes(w) && !e.replacementText.includes(w))),
        );
        params.onStage?.('Checking the surviving minimal edits on this device…');
        const rescueCheck = readComparison(await generateLocal(
          NANO_CHECK,
          JSON.stringify({
            original: snapshot.candidateText,
            proposed: rescuedPreview,
            privateNote,
            intendedPoint,
            pinnedWording: protectedWords,
            privacyCluesToReduce: rescuedClues,
            earlierPosts: citedEvidence,
            wordsToOmit: existingKeepOuts,
          }),
          checkSchema,
          run,
        ));
        if (rescueCheck.verdict === 'accept') {
          edits = rescued.validatedEdits;
        }
      }
    }
    if (outcome === 'proposed_change' && !edits.length) {
      outcome = 'retained_with_limit';
      remaining = remaining || 'The suggested wording did not pass the local checks. Review the flagged passage before sharing.';
    }
  }
  const proposedText = applyAcceptedEdits(snapshot.candidateText, edits);
  const findingAssessments = assessed.map(({ assessment, words }) => {
    if (assessment.stance !== 'addressed_by_edit') return assessment;
    const applied = edits.filter(e => words.some(w => e.originalText.includes(w) && !e.replacementText.includes(w)));
    const remainingWords = words.filter(w => keepOutCount(proposedText, w));
    if (applied.length && !remainingWords.length) return { ...assessment, editIds: applied.map(e => e.id) };
    const note = remainingWords.length ? 'The draft still contains ' + remainingWords.map(w => '“' + w + '”').join(', ') + '.' : 'The draft wording was kept.';
    retainedLinks.push(note);
    return { ...assessment, stance: outcome === 'unresolved_conflict' ? 'unresolved_conflict' as const : 'deliberately_retained' as const,
      note: assessment.note + ' ' + note };
  });
  for (const link of retainedLinks) {
    if (!remaining.includes(link)) remaining = [remaining, link].filter(Boolean).join(' ');
  }
  const stillPresent = existingKeepOuts.filter(p => keepOutCount(proposedText, p));
  if (stillPresent.length) {
    const message = 'The draft still contains wording you asked to keep out: ' + stillPresent.join(', ') + '. Review it before sending.';
    remaining = [remaining, message].filter(Boolean).join(' ');
    if (!edits.length && !conflictExplanation) outcome = 'retained_with_limit';
  }
  const elapsedMs = Math.round(performance.now() - startMs);

  const usingWebGpu = isWebGpuEngineReady();
  return {
    reviewTopics,
    proposalId: `prop_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    requestId: params.requestId,
    sessionGeneration: params.sessionGeneration,
    origin: params.origin,
    linkedCloudReviewId: params.cloudReview?.reviewId ?? null,
    snapshot: params.snapshot,
    privateContextRevision: params.privateContextRevision,
    inferenceSource: 'ON_DEVICE',
    observedModel: usingWebGpu
      ? getLoadedWebGpuModelLabel()
      : 'Gemini Nano (on-device via Chrome Prompt API)',
    outcome, intendedPointReadback: intendedPoint,
    edits, rejectedEdits: rejectedByAttempt.flat(), summary: summarizeEdits(edits, remaining), conflictExplanation,
    findingAssessments,
    elapsedMs,
  };
}
