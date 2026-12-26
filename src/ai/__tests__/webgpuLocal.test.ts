import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MLCEngineInterface } from '@mlc-ai/web-llm';
import {
  __setWebGpuEngineForTest,
  checkWebGpuSupport,
  formatWebGpuModelName,
  generateWebGpuTurn,
  getConfiguredWebGpuModelId,
  initWebGpuLocalEngine,
  isWebGpuEngineReady,
  WebGpuDeviceError,
} from '../webgpuLocal';
import { checkLocalRuntimeStatus } from '../hybridService';

const webllm = vi.hoisted(() => ({ imports: 0, reload: vi.fn() }));
vi.mock('@mlc-ai/web-llm', () => {
  webllm.imports++;
  return {
    MLCEngine: class {
      reload = webllm.reload;
      unload = async () => {};
      interruptGenerate = () => {};
      chat = { completions: { create: async () => ({ choices: [{ message: { content: '{"ready":true}' } }] }) } };
    },
  };
});

function stubAdapter(...features: string[]) {
  Object.defineProperty(navigator, 'gpu', {
    configurable: true, value: { requestAdapter: async () => ({ features: new Set(features) }) },
  });
}

describe('Cross-browser WebGPU local engine fallback', () => {
  afterEach(() => {
    __setWebGpuEngineForTest(null);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    localStorage.clear();
    Reflect.deleteProperty(navigator, 'gpu');
  });

  it('refuses a model the graphics device cannot run before downloading anything', async () => {
    stubAdapter();
    expect(await checkLocalRuntimeStatus()).toMatchObject({ availability: 'downloadable', engine: 'webgpu', shaderF16: false });
    await expect(initWebGpuLocalEngine(() => {}, 'Qwen3.5-4B-q4f16_1-MLC')).rejects.toThrow(/cannot run Qwen 3.5 4B.*Gemma 4 E2B/);
    expect(webllm.imports).toBe(0);
    expect(webllm.reload).not.toHaveBeenCalled();
    stubAdapter('shader-f16');
    expect(await checkLocalRuntimeStatus()).toMatchObject({ shaderF16: true });
  });

  it('remembers a downloaded model for the next visit while its files are still in the browser', async () => {
    stubAdapter('shader-f16');
    const has = vi.fn(async () => true);
    vi.stubGlobal('caches', { has });
    expect((await checkLocalRuntimeStatus()).downloadedModelId).toBeUndefined();
    await initWebGpuLocalEngine(() => {}, 'Qwen3.5-9B-q4f16_1-MLC');
    __setWebGpuEngineForTest(null); // a new visit starts with no model in memory
    expect(await checkLocalRuntimeStatus()).toMatchObject({ availability: 'downloadable', downloadedModelId: 'Qwen3.5-9B-q4f16_1-MLC' });
    expect(has).toHaveBeenCalledWith('webllm/model');
    has.mockResolvedValue(false);
    expect((await checkLocalRuntimeStatus()).downloadedModelId).toBeUndefined();
  });

  it.each([
    Object.assign(new Error('Model not loaded before trying to complete ChatCompletionRequest. Please ensure you have called `MLCEngine.reload(model)`'), { name: 'ModelNotLoadedError' }),
    new Error('Object has already been disposed'),
  ])('lets the writer load the model again after the GPU reset: $message', async (error) => {
    __setWebGpuEngineForTest({
      chat: { completions: { create: vi.fn().mockRejectedValue(error) } }, interruptGenerate: vi.fn(), unload: vi.fn().mockResolvedValue(undefined),
    } as unknown as MLCEngineInterface);
    await expect(generateWebGpuTurn({ systemInstruction: 'System', userPrompt: 'User', responseConstraint: { type: 'object' } }))
      .rejects.toThrow(WebGpuDeviceError);
    expect(isWebGpuEngineReady()).toBe(false);
  });

  it('reports WebGPU unavailable cleanly when navigator.gpu is absent', async () => {
    expect(isWebGpuEngineReady()).toBe(false);
    expect(await checkWebGpuSupport()).toBeNull();
    expect(formatWebGpuModelName('Qwen3.5-9B-q4f16_1-MLC')).toBe('Qwen 3.5 9B (WebGPU)');
    expect(formatWebGpuModelName('gemma-4-E2B-it-q4f32_1-MLC')).toBe('Gemma 4 E2B (WebGPU)');
  });

  it('accepts curated defaults and replaces a retired model override', () => {
    vi.stubEnv('VITE_WEBGPU_LOCAL_MODEL', 'gemma-4-E2B-it-q4f16_1-MLC');
    expect(getConfiguredWebGpuModelId()).toBe('gemma-4-E2B-it-q4f32_1-MLC');
    vi.stubEnv('VITE_WEBGPU_LOCAL_MODEL', 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC');
    expect(getConfiguredWebGpuModelId()).toBe('Qwen3.5-4B-q4f16_1-MLC');
  });

  it('passes JSON schema response_format locally, strips thinking tags, and honors AbortSignal', async () => {
    const create = vi.fn().mockResolvedValue({
      choices: [{ message: { content: '<think>internal</think>{"topics":["employer"],"privateValues":[]}' } }],
    });
    const interruptGenerate = vi.fn();
    __setWebGpuEngineForTest({
      chat: { completions: { create } },
      interruptGenerate,
    } as unknown as MLCEngineInterface, 'Qwen3.5-9B-q4f16_1-MLC');

    expect(isWebGpuEngineReady()).toBe(true);
    const schema = { type: 'object', properties: { topics: { type: 'array' } } };
    const text = await generateWebGpuTurn({
      systemInstruction: 'System prompt',
      userPrompt: '{"privacyConcern":"keep employer private"}',
      responseConstraint: schema,
    });
    expect(text).toBe('{"topics":["employer"],"privateValues":[]}');
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        temperature: 0,
        extra_body: { enable_thinking: false },
        response_format: {
          type: 'json_object',
          schema: JSON.stringify(schema),
        },
      }),
    );

    const controller = new AbortController();
    controller.abort(new DOMException('Cancelled', 'AbortError'));
    await expect(
      generateWebGpuTurn({
        systemInstruction: 'System',
        userPrompt: 'User',
        responseConstraint: schema,
        signal: controller.signal,
      }),
    ).rejects.toThrow();
  });

  it('keeps the model loaded when the writer stops a check, and starts the next turn once the stopped one has ended', async () => {
    const endings: (() => void)[] = [];
    const create = vi.fn(() => new Promise((resolve) => {
      endings.push(() => resolve({ choices: [{ message: { content: `{"turn":${endings.length}}` } }] }));
    }));
    const unload = vi.fn().mockResolvedValue(undefined);
    const interruptGenerate = vi.fn();
    __setWebGpuEngineForTest({ chat: { completions: { create } }, interruptGenerate, unload } as unknown as MLCEngineInterface);
    const turn = (signal?: AbortSignal) =>
      generateWebGpuTurn({ systemInstruction: 'System', userPrompt: 'User', responseConstraint: { type: 'object' }, signal });

    const first = new AbortController();
    const stopped = turn(first.signal);
    await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    first.abort(new DOMException('Cancelled', 'AbortError'));
    await expect(stopped).rejects.toThrow('Cancelled');
    expect(interruptGenerate).toHaveBeenCalledOnce();
    expect(unload).not.toHaveBeenCalled();
    expect(isWebGpuEngineReady()).toBe(true);

    // A turn that is stopped while it waits never reaches the GPU.
    const second = new AbortController();
    const waiting = turn(second.signal);
    second.abort(new DOMException('Cancelled again', 'AbortError'));
    await expect(waiting).rejects.toThrow('Cancelled again');
    const third = turn();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(create).toHaveBeenCalledTimes(1);
    endings[0]!();
    await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    endings[1]!();
    await expect(third).resolves.toBe('{"turn":2}');
  });

  it('auto-unloads and reports WebGpuDeviceError on GPU OOM/device-lost and enforces per-turn timeouts', async () => {
    const unload = vi.fn().mockResolvedValue(undefined);
    const interruptGenerate = vi.fn();
    __setWebGpuEngineForTest({
      chat: {
        completions: {
          create: vi.fn().mockRejectedValue(new Error('WebGPU device lost: out of memory')),
        },
      },
      interruptGenerate,
      unload,
    } as unknown as MLCEngineInterface, 'Qwen3.5-9B-q4f16_1-MLC');

    await expect(
      generateWebGpuTurn({
        systemInstruction: 'System',
        userPrompt: 'User',
        responseConstraint: { type: 'object' },
      }),
    ).rejects.toThrow(WebGpuDeviceError);
    expect(unload).toHaveBeenCalledOnce();
    expect(isWebGpuEngineReady()).toBe(false);

    // Timeout interrupts hung generation cleanly
    const hungInterrupt = vi.fn();
    __setWebGpuEngineForTest({
      chat: {
        completions: {
          create: vi.fn(() => new Promise(() => {})),
        },
      },
      interruptGenerate: hungInterrupt,
      unload: vi.fn(() => new Promise(() => {})),
    } as unknown as MLCEngineInterface, 'Qwen3.5-4B-q4f16_1-MLC');

    await expect(
      generateWebGpuTurn({
        systemInstruction: 'System',
        userPrompt: 'User',
        responseConstraint: { type: 'object' },
        timeoutMs: 25,
      }),
    ).rejects.toThrow(WebGpuDeviceError);
    expect(hungInterrupt).toHaveBeenCalled();
    expect(isWebGpuEngineReady()).toBe(false);

  });
});
