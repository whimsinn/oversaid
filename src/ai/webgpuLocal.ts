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
  { id: 'Qwen3.5-9B-q4f16_1-MLC', label: 'Qwen 3.5 9B', vramGb: 6.3, downloadGb: 5 },
  { id: 'Qwen3.5-4B-q4f16_1-MLC', label: 'Qwen 3.5 4B', vramGb: 3.8, downloadGb: 2.4 },
  { id: 'gemma-4-E2B-it-q4f32_1-MLC', label: 'Gemma 4 E2B', vramGb: 3.8, downloadGb: 2.8 },
] as const;

export const DEFAULT_WEBGPU_MODEL_ID = WEBGPU_MODEL_OPTIONS[0].id;
const DEFAULT_WEBGPU_TURN_TIMEOUT_MS = 90_000;

export class WebGpuDeviceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WebGpuDeviceError';
  }
}

export function getConfiguredWebGpuModelId(): string {
  const configured = String(import.meta.env.VITE_WEBGPU_LOCAL_MODEL ?? '').trim();
  const override = configured === 'gemma-4-E2B-it-q4f16_1-MLC'
    ? 'gemma-4-E2B-it-q4f32_1-MLC'
    : configured;
  return WEBGPU_MODEL_OPTIONS.find(model => model.id === override)?.id ?? DEFAULT_WEBGPU_MODEL_ID;
}

/**
 * Inspects the local WebGPU adapter's buffer ceiling to advise a memory-safe default model
 * without allocating GPU weights. Falls back cleanly to the configured default if unavailable.
 */
export async function recommendWebGpuModelId(): Promise<string> {
  const configured = String(import.meta.env.VITE_WEBGPU_LOCAL_MODEL ?? '').trim();
  if (configured) return getConfiguredWebGpuModelId();
  if (typeof navigator === 'undefined') return DEFAULT_WEBGPU_MODEL_ID;
  const gpu = (navigator as unknown as {
    gpu?: { requestAdapter?: () => Promise<{ limits?: { maxBufferSize?: number } } | null> };
  }).gpu;
  if (!gpu || typeof gpu.requestAdapter !== 'function') return DEFAULT_WEBGPU_MODEL_ID;
  try {
    const adapter = await gpu.requestAdapter();
    const maxBuffer = adapter?.limits?.maxBufferSize;
    if (typeof maxBuffer === 'number' && maxBuffer > 0 && maxBuffer < 1_073_741_824) {
      return 'Qwen3.5-4B-q4f16_1-MLC';
    }
  } catch {
    // ignore probe errors
  }
  return DEFAULT_WEBGPU_MODEL_ID;
}

export function formatWebGpuModelName(modelId = getConfiguredWebGpuModelId()): string {
  const label = WEBGPU_MODEL_OPTIONS.find(model => model.id === modelId)?.label ?? modelId;
  return `${label} (WebGPU)`;
}

let cachedEngine: MLCEngineInterface | null = null;
let loadedModelId: string | null = null;
let loadingModel: { id: string; promise: Promise<MLCEngineInterface> } | null = null;

export function isWebGpuEngineReady(): boolean {
  return cachedEngine !== null;
}

export function getLoadedWebGpuModelLabel(): string {
  return formatWebGpuModelName(loadedModelId ?? getConfiguredWebGpuModelId());
}

export function getLoadedWebGpuModelId(): string | null {
  return loadedModelId;
}

/**
 * Checks whether the current browser exposes a working WebGPU adapter without allocating a model.
 */
export async function checkWebGpuAvailable(): Promise<boolean> {
  if (typeof navigator === 'undefined') return false;
  const gpu = (navigator as unknown as { gpu?: { requestAdapter?: () => Promise<unknown> } }).gpu;
  if (!gpu || typeof gpu.requestAdapter !== 'function') return false;
  try {
    const adapter = await gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

/**
 * Checks whether the configured WebGPU model weights are already cached in this browser.
 */
export async function isWebGpuModelCached(modelId = getConfiguredWebGpuModelId()): Promise<boolean> {
  try {
    const webllm = await import('@mlc-ai/web-llm');
    if (typeof webllm.hasModelInCache === 'function') {
      return await webllm.hasModelInCache(modelId);
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Downloads (once, cached in browser storage) and initializes the WebGPU local model.
 * Must be triggered explicitly by a user click.
 */
export async function initWebGpuLocalEngine(
  onProgress: (progress01: number, text?: string) => void,
  modelId = getConfiguredWebGpuModelId(),
): Promise<MLCEngineInterface> {
  if (loadingModel) {
    if (loadingModel.id === modelId) return loadingModel.promise;
    throw new Error('Wait for the current model to finish loading.');
  }
  if (cachedEngine && loadedModelId === modelId) {
    onProgress(1, 'Ready');
    return cachedEngine;
  }

  const promise = (async () => {
    if (!await checkWebGpuAvailable()) {
      throw new Error('WebGPU is not available in this browser or device.');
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
        onProgress(pct, report.text);
      },
    });
    try {
      await engine.reload(modelId);
      onProgress(1, 'Checking local editing');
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
 * generation, and unloads cleanly if the browser GPU context is lost or runs out of VRAM.
 */
interface WebGpuTurn {
  systemInstruction: string;
  userPrompt: string;
  responseConstraint: object;
  signal?: AbortSignal;
  timeoutMs?: number;
}

async function runStructuredTurn(engine: MLCEngineInterface, modelId: string | null, params: WebGpuTurn & { maxTokens?: number }): Promise<string> {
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
    const reply = await waitWithSignal(runSignal, () => engine.chat.completions.create({
      messages: [
        { role: 'system', content: params.systemInstruction + '\nReturn one compact JSON object matching this schema. Keep explanations to one sentence.\n' + schema },
        { role: 'user', content: params.userPrompt },
      ],
      temperature: 0,
      max_tokens: params.maxTokens ?? 1024,
      ...(modelId?.startsWith('Qwen3.5-') ? { extra_body: { enable_thinking: false } } : {}),
      response_format: {
        type: 'json_object',
        schema,
      },
    }));
    runSignal.throwIfAborted();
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
    if (cachedEngine === engine && (error instanceof WebGpuDeviceError || params.signal?.aborted)) {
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
