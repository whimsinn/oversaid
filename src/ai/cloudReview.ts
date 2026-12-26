import {
  AIError,
  getGenerativeModel,
  InferenceMode,
  InferenceSource,
  type GenerativeModel,
} from 'firebase/ai';
import {
  buildCloudReviewPayload,
} from '../domain/boundary';
import type {
  CloudReviewResult,
  PublicSnapshot,
} from '../domain/types';
import { cloudThinkingForPostCount, PINNED_CLOUD_MODEL } from '../domain/types';
import type {
  CloudReader,
  ProviderId,
} from '../domain/cloudReader';
import {
  CloudRequestError,
  requestReview,
} from './cloudProviders';
import {
  cloudThinkingConfig,
  getApprovedCloudAI,
} from './firebaseClient';
import {
  buildCloudReaderUserPrompt,
  readerSchema,
  CLOUD_READER_SYSTEM_INSTRUCTION,
  readStructuredReview,
  tidyReaderReply,
} from './schemas';

// Make one cloud request per approval.
async function generateCloudContent(model: GenerativeModel, prompt: string, signal?: AbortSignal) {
  const modelName = model.model.split('/').at(-1);
  // Full-archive packets can reach several hundred thousand characters; allow 30s more per 100K, up to 3 minutes.
  const sizeAllowance = Math.min(180_000, Math.floor(prompt.length / 100_000) * 30_000);
  const timeout = (modelName === PINNED_CLOUD_MODEL ? 120_000 : 60_000) + sizeAllowance;
  // The SDK stops its own timer when the headers arrive. This one also covers a reply that stalls partway.
  const whole = new AbortController();
  const timer = setTimeout(() => whole.abort(new DOMException('Timeout has expired.', 'AbortError')), timeout + 1_000);
  try {
    return await model.generateContent(prompt, {
      signal: signal ? AbortSignal.any([signal, whole.signal]) : whole.signal,
      timeout,
    });
  } catch (error) {
    if (!(error instanceof AIError)) throw error;
    const data = error.customErrorData;
    if (/\(appCheck\//.test(error.message)) {
      throw new CloudRequestError('Google could not verify this browser, so nothing was sent. Your draft stayed on this device. Check your connection and try again.');
    }
    if (!data?.status && /failed to fetch|networkerror|load failed/i.test(error.message)) {
      throw new CloudRequestError('The connection to Gemini dropped. Check your connection, then preview this version again.', 'unknown');
    }
    const info = data?.errorDetails?.find(d => d['@type'] === 'type.googleapis.com/google.rpc.ErrorInfo');
    if (info?.reason === 'SERVICE_DISABLED') {
      const api = info.metadata?.service === 'generativelanguage.googleapis.com' ? 'Gemini Developer API' : 'Firebase AI Logic API';
      throw new Error(`Firebase reports that the ${api} is disabled. Finish Gemini Developer API setup in Firebase AI Logic. Recently enabled projects can take a few minutes to become available.`);
    }
    if (info?.reason === 'USER_PROJECT_DENIED') {
      throw new Error('Firebase reached Gemini, but the project’s service account lacks permission to use it. If setup just finished, wait a few minutes before approving another attempt.');
    }
    if (data?.status === 429 || data?.status === 503 || (data?.status === 500 && /high demand/i.test(error.message))) {
      const details = data.errorDetails ?? [];
      const quotas = details.find(d => d['@type'] === 'type.googleapis.com/google.rpc.QuotaFailure')?.violations;
      const dailyLimit = data.status === 429 && Array.isArray(quotas) &&
        quotas.some(q => /per[_ ]?day/i.test(String(q?.quotaId) + String(q?.quotaMetric)));
      const message = dailyLimit ? `Gemini's daily quota for ${modelName} has been reached.` :
        data.status === 429 ? 'Gemini reported a quota or rate limit for this project.' : `${modelName} is temporarily busy.`;
      const delay = details.find(d => d['@type'] === 'type.googleapis.com/google.rpc.RetryInfo')?.retryDelay;
      const retryMs = typeof delay === 'string' && /^\d+(?:\.\d+)?s$/.test(delay) ? Number.parseFloat(delay) * 1000 : NaN;
      // Round the displayed minute up so the suggested time respects the full provider delay.
      const retryAt = new Date(Math.ceil((Date.now() + retryMs) / 60_000) * 60_000);
      const retry = Number.isFinite(retryAt.getTime())
        ? 'You can approve another review after ' + retryAt.toLocaleString(undefined, {
          month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
        }) + '.'
        : 'You can preview this version and try again later.';
      throw new Error(message + ' ' + retry + ' Local editing is available.');
    }
    if (data?.status) {
      throw new CloudRequestError(data.status >= 500 ? 'Gemini is having trouble right now. Try again in a few minutes.' :
        'Gemini could not run this review. Preview it again to retry, or open Get help in the account menu.');
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** The writer's own model and key. The key goes to that provider and nowhere else. */
export interface OwnReader {
  reader: CloudReader;
  key: string;
}

/**
 * Runs the approved outside reading, with the included Gemini model or with the writer's own provider.
 * Constructs payload ONLY through the allow-listed `buildCloudReviewPayload(snapshot)`.
 * Supports explicit AbortSignal cancellation on Clear.
 */
export async function runApprovedCloudReview(params: {
  requestId: string;
  sessionGeneration: number;
  snapshot: PublicSnapshot;
  signal?: AbortSignal;
  onDispatch?: () => void;
  /** Left out for the model included with Oversaid. */
  own?: OwnReader | null;
}): Promise<CloudReviewResult> {
  // Strictly allow-listed outbound payload (excludes all private fields, labels, pins, history)
  const outboundPayload = buildCloudReviewPayload(params.snapshot);
  const userPrompt = buildCloudReaderUserPrompt(outboundPayload);
  const provider = params.own?.reader.provider;
  const model = provider ? params.own!.reader.model : PINNED_CLOUD_MODEL;
  const validated = provider
    ? await readWithOwnKey({ ...params.own!.reader, provider }, params.own!.key)
    : readStructuredReview(await readWithIncludedModel(), params.snapshot);

  async function readWithOwnKey(reader: CloudReader & { provider: ProviderId }, key: string) {
    const answer = await requestReview({
      reader, key, system: CLOUD_READER_SYSTEM_INSTRUCTION, prompt: userPrompt, schema: readerSchema(outboundPayload),
      effort: cloudThinkingForPostCount(outboundPayload.excerpts.length), signal: params.signal, onDispatch: params.onDispatch,
    });
    try {
      return readStructuredReview(tidyReaderReply(answer, params.snapshot), params.snapshot);
    } catch {
      throw new CloudRequestError(`${reader.modelLabel} replied in a form Oversaid cannot check. Try again, or choose another model in Settings.`);
    }
  }

  async function readWithIncludedModel() {
    const { ai } = await getApprovedCloudAI(params.signal);
    const cloudModel = getGenerativeModel(ai, {
      mode: InferenceMode.ONLY_IN_CLOUD,
      inCloudParams: {
        model: PINNED_CLOUD_MODEL,
        systemInstruction: CLOUD_READER_SYSTEM_INSTRUCTION,
        generationConfig: {
          responseMimeType: 'application/json',
          responseJsonSchema: readerSchema(outboundPayload),
          thinkingConfig: cloudThinkingConfig(outboundPayload.excerpts.length),
        },
      },
    });

    params.signal?.throwIfAborted();
    params.onDispatch?.();
    const result = await generateCloudContent(cloudModel, userPrompt, params.signal);
    if (result.response.inferenceSource !== InferenceSource.IN_CLOUD) {
      throw new Error(
        `Expected IN_CLOUD inference source, got "${String(result.response.inferenceSource)}".`,
      );
    }
    try {
      return result.response.text();
    } catch {
      throw new CloudRequestError('Gemini declined to review this text. Reword it or leave out a post, then try again.');
    }
  }

  return {
    reviewId: `cloud_read_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    requestId: params.requestId,
    sessionGeneration: params.sessionGeneration,
    snapshot: params.snapshot,
    inferenceSource: 'IN_CLOUD',
    requestedModel: model,
    observedModel: model,
    attributes: validated.attributes,
    findings: validated.findings,
    completedAt: new Date().toISOString(),
  };
}
