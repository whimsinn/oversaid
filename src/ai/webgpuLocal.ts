import type { MLCEngineInterface } from '@mlc-ai/web-llm';
import { waitWithSignal } from './abort';

/**
 * Cross-browser on-device WebGPU fallback engine (Safari, Firefox, Edge, and Chrome without Built-in AI).
 * Strictly local: model weights download once from the public model registry into the browser Cache API,
 * and every prompt / private note / edit runs exclusively on the user's local GPU.
 *
 * Chrome Built-in Gemini Nano (via Firebase AI Logic ONLY_ON_DEVICE) always takes priority when available.
 */

export const WEBGPU_MODEL_OPTIONS = [
  { id: 'Qwen3.5-4B-q4f16_1-MLC', label: 'Qwen 3.5 4B', vramGb: 3.8, downloadGb: 2.4 },
  { id: 'Qwen3.5-9B-q4f16_1-MLC', label: 'Qwen 3.5 9B', vramGb: 6.3, downloadGb: 5 },
  { id: 'gemma-4-E2B-it-q4f32_1-MLC', label: 'Gemma 4 E2B', vramGb: 3.8, downloadGb: 2.8 },
] as const;

export const DEFAULT_WEBGPU_MODEL_ID = WEBGPU_MODEL_OPTIONS[0].id;
/** The one model that runs without the shader-f16 graphics feature. */
const F32_WEBGPU_MODEL_ID = 'gemma-4-E2B-it-q4f32_1-MLC';
const DOWNLOADED_MODEL_KEY = 'oversaid.localModel';
const DEFAULT_WEBGPU_TURN_TIMEOUT_MS = 90_000;

export class WebGpuDeviceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WebGpuDeviceError';
  }
}

/** The request and its answer do not fit the model's context window. The model stays loaded. */
export class WebGpuCapacityError extends Error {
  constructor() {
    super('This request is too long for the local model.');
    this.name = 'WebGpuCapacityError';
  }
}

export function getConfiguredWebGpuModelId(): string {
  const configured = String(import.meta.env.VITE_WEBGPU_LOCAL_MODEL ?? '').trim();
  const override = configured === 'gemma-4-E2B-it-q4f16_1-MLC'
    ? 'gemma-4-E2B-it-q4f32_1-MLC'
    : configured;
  return WEBGPU_MODEL_OPTIONS.find(model => model.id === override)?.id ?? DEFAULT_WEBGPU_MODEL_ID;
}

/** The models this graphics device can run. WebLLM itself notices a missing feature only after the full download. */
export function webGpuModelOptions(shaderF16 = true) {
  return WEBGPU_MODEL_OPTIONS.filter(model => shaderF16 || !model.id.includes('q4f16'));
}

/** Keeps the chosen model when this graphics device can run it. */
export function supportedWebGpuModelId(modelId: string, shaderF16 = true): string {
  return webGpuModelOptions(shaderF16).some(model => model.id === modelId) ? modelId : F32_WEBGPU_MODEL_ID;
}

export function formatWebGpuModelName(modelId = getConfiguredWebGpuModelId()): string {
  const label = WEBGPU_MODEL_OPTIONS.find(model => model.id === modelId)?.label ?? modelId;
  return `${label} (WebGPU)`;
}

let cachedEngine: MLCEngineInterface | null = null;
let loadedModelId: string | null = null;
let loadingModel: { id: string; promise: Promise<MLCEngineInterface> } | null = null;
/** The latest turn of each engine. A stopped turn holds the GPU until the step in progress is done. */
const latestTurns = new WeakMap<MLCEngineInterface, Promise<unknown>>();

export function isWebGpuEngineReady(): boolean {
  return cachedEngine !== null;
}

export function getLoadedWebGpuModelLabel(): string {
  return formatWebGpuModelName(loadedModelId ?? getConfiguredWebGpuModelId());
}

export function getLoadedWebGpuModelId(): string | null {
  return loadedModelId;
}

/** Null without a working adapter. Most models also need its shader-f16 feature. */
export async function checkWebGpuSupport(): Promise<{ shaderF16: boolean } | null> {
  if (typeof navigator === 'undefined') return null;
  const gpu = (navigator as unknown as { gpu?: { requestAdapter?: () => Promise<{ features?: ReadonlySet<string> } | null> } }).gpu;
  if (!gpu || typeof gpu.requestAdapter !== 'function') return null;
  try {
    const adapter = await gpu.requestAdapter();
    return adapter ? { shaderF16: adapter.features?.has('shader-f16') ?? false } : null;
  } catch {
    return null;
  }
}

/** The model a past visit downloaded, if its files are still here. WebLLM is far too large to import for this. */
export async function getDownloadedWebGpuModelId(): Promise<string | undefined> {
  try {
    const modelId = localStorage.getItem(DOWNLOADED_MODEL_KEY);
    const known = WEBGPU_MODEL_OPTIONS.find(model => model.id === modelId)?.id;
    return known && await caches.has('webllm/model') ? known : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Downloads (once, cached in browser storage) and initializes the WebGPU local model.
 * Must be triggered explicitly by a user click.
 */
export async function initWebGpuLocalEngine(
  onProgress: (progress01: number) => void,
  modelId = getConfiguredWebGpuModelId(),
): Promise<MLCEngineInterface> {
  if (loadingModel) {
    if (loadingModel.id === modelId) return loadingModel.promise;
    throw new Error('Wait for the current model to finish loading.');
  }
  if (cachedEngine && loadedModelId === modelId) {
    onProgress(1);
    return cachedEngine;
  }

  const promise = (async () => {
    const support = await checkWebGpuSupport();
    if (!support) throw new Error('WebGPU is not available in this browser or device.');
    if (supportedWebGpuModelId(modelId, support.shaderF16) !== modelId) {
      throw new Error(`This graphics device cannot run ${formatWebGpuModelName(modelId)}. Choose ${formatWebGpuModelName(F32_WEBGPU_MODEL_ID)} instead.`);
    }
    const { MLCEngine } = await import('@mlc-ai/web-llm');
    const previousEngine = cachedEngine;
    cachedEngine = null;
    loadedModelId = null;
    await previousEngine?.unload();
    const engine = new MLCEngine({
      initProgressCallback: (report) => {
        const pct = typeof report.progress === 'number' && Number.isFinite(report.progress)
          ? Math.max(0, Math.min(1, report.progress))
          : 0;
        onProgress(pct);
      },
    });
    try {
      await engine.reload(modelId);
      onProgress(1);
      const sample = await runStructuredTurn(engine, modelId, {
        systemInstruction: 'Answer in JSON.',
        userPrompt: 'Return {"ready":true}.',
        responseConstraint: {
          type: 'object', properties: { ready: { type: 'boolean' } }, required: ['ready'], additionalProperties: false,
        },
        maxTokens: 48,
      });
      if (JSON.parse(sample)?.ready !== true) throw new Error('The model failed its local editing check.');
    } catch (error) {
      void engine.unload().catch(() => undefined);
      throw error;
    }
    cachedEngine = engine;
    loadedModelId = modelId;
    try { localStorage.setItem(DOWNLOADED_MODEL_KEY, modelId); } catch { /* The next visit offers the download again. */ }
    return engine;
  })();
  loadingModel = { id: modelId, promise };

  try {
    return await promise;
  } finally {
    loadingModel = null;
  }
}

/**
 * Runs a single isolated JSON-schema-constrained local turn on the loaded WebGPU engine.
 * Never makes any network request; enforces a per-turn timeout, honors AbortSignal by interrupting
 * generation, and unloads cleanly if the browser GPU context is lost or runs out of VRAM. Stopping a
 * turn keeps the model loaded, because loading gigabytes again would make the writer wait.
 */
interface WebGpuTurn {
  systemInstruction: string;
  userPrompt: string;
  responseConstraint: object;
  signal?: AbortSignal;
  timeoutMs?: number;
}

async function runStructuredTurn(engine: MLCEngineInterface, modelId: string | null, params: WebGpuTurn & { maxTokens?: number }): Promise<string> {
  const maxTokens = params.maxTokens ?? 1024;
  const timeoutMs = params.timeoutMs ?? DEFAULT_WEBGPU_TURN_TIMEOUT_MS;
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const runSignal = params.signal ? AbortSignal.any([params.signal, timeoutSignal]) : timeoutSignal;
  runSignal.throwIfAborted();

  const onAbort = () => {
    try {
      engine.interruptGenerate();
    } catch {
      // ignore interrupt errors during shutdown
    }
  };
  runSignal.addEventListener('abort', onAbort, { once: true });

  try {
    const schema = JSON.stringify(params.responseConstraint);
    const reply = await waitWithSignal(runSignal, async () => {
      await latestTurns.get(engine);
      runSignal.throwIfAborted();
      const turn = engine.chat.completions.create({
        messages: [
          { role: 'system', content: params.systemInstruction + '\nReturn one compact JSON object matching this schema. Keep explanations to one sentence.\n' + schema },
          { role: 'user', content: params.userPrompt },
        ],
        temperature: 0,
        max_tokens: maxTokens,
        ...(modelId?.startsWith('Qwen3.5-') ? { extra_body: { enable_thinking: false } } : {}),
        response_format: {
          type: 'json_object',
          schema,
        },
      });
      latestTurns.set(engine, turn.catch(() => undefined));
      return turn;
    });
    runSignal.throwIfAborted();
    // The window filled up before the answer was complete.
    if (reply.choices?.[0]?.finish_reason === 'length' && (reply.usage?.completion_tokens ?? maxTokens) < maxTokens) throw new WebGpuCapacityError();
    const content = reply.choices?.[0]?.message?.content ?? '';
    // Strip any reasoning block if a thinking-capable model is configured via env override.
    return content.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  } catch (error) {
    if (params.signal?.aborted) throw params.signal.reason;
    if (timeoutSignal.aborted) {
      throw new WebGpuDeviceError(
        'The local model timed out. Reload it or choose a smaller model.',
      );
    }
    const msg = error instanceof Error ? error.message : String(error);
    if (/device\s*lost|out\s*of\s*memory|oom|allocation\s*failed|gpu.*error|context\s*lost/i.test(msg)) {
      throw new WebGpuDeviceError(
        'Your GPU ran out of memory or reset during local editing. Switch to a lighter model (Qwen 3.5 4B or Gemma 4 E2B) and try again.',
      );
    }
    // WebLLM unloads the model itself when the browser resets the GPU, so only a new load helps.
    if ((error instanceof Error && error.name === 'ModelNotLoadedError') || /already been disposed/i.test(msg)) {
      throw new WebGpuDeviceError('Your GPU reset and the local model was unloaded. Load it again to continue.');
    }
    if (error instanceof Error && error.name === 'ContextWindowSizeExceededError') throw new WebGpuCapacityError();
    if (/grammar matcher|failed to sample a valid token/i.test(msg)) {
      throw new WebGpuDeviceError('This model could not produce a structured response on your GPU. Choose another model or continue editing manually.');
    }
    throw error;
  } finally {
    runSignal.removeEventListener('abort', onAbort);
  }
}

export async function generateWebGpuTurn(params: WebGpuTurn): Promise<string> {
  const engine = cachedEngine;
  if (!engine) throw new Error('On-device WebGPU model is not loaded yet.');
  params.signal?.throwIfAborted();
  try {
    return await runStructuredTurn(engine, loadedModelId, params);
  } catch (error) {
    if (cachedEngine === engine && error instanceof WebGpuDeviceError) {
      cachedEngine = null;
      loadedModelId = null;
      void engine.unload?.().catch(() => undefined);
    }
    throw error;
  }
}

/** Test hook to reset or inject a mock WebGPU engine without touching real GPU weights. */
export function __setWebGpuEngineForTest(engine: MLCEngineInterface | null, modelId?: string): void {
  cachedEngine = engine;
  loadedModelId = engine ? (modelId ?? DEFAULT_WEBGPU_MODEL_ID) : null;
}
